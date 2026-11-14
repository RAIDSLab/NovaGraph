#include "../graph.h"
#include "../typed_arrays.h"
#include <cmath>
#include <algorithm>
#include <vector>

#define MIN_SCALE 5
#define MAX_SCALE 30

static double scaleCentrality(double centrality, double max_centrality)
{
    // All-zero (or empty) scores: avoid 0/0 = NaN sizes.
    if (!(max_centrality > 0) || std::isnan(centrality))
        return MIN_SCALE;
    return MIN_SCALE + (MAX_SCALE - MIN_SCALE) * (centrality / max_centrality);
}

static val make_centrality_result(
    const char *algorithm,
    const double *scores,
    size_t n,
    double max_centrality,
    val data)
{
    std::vector<float> sizes(n);
    for (size_t i = 0; i < n; ++i)
    {
        double value = scores[i];
        double used = std::isnan(value) ? 0 : value;
        sizes[i] = static_cast<float>(scaleCentrality(used, max_centrality));
    }

    data.set("algorithm", std::string(algorithm));
    val result = val::object();
    result.set("scores", copyFloat64(scores, n));
    result.set("sizes", copyFloat32(sizes.data(), sizes.size()));
    result.set("mode", MODE_SIZE_SCALAR);
    result.set("data", data);
    return result;
}

static val from_real_vector(
    const char *algorithm,
    igraph_vector_t *vec,
    double max_centrality,
    val data)
{
    const size_t n = static_cast<size_t>(igraph_vector_size(vec));
    return make_centrality_result(algorithm, VECTOR(*vec), n, max_centrality, data);
}

val betweenness_centrality(void)
{
    IGraphVector betweenness;
    igraph_betweenness(&globalGraph, betweenness.vec(), igraph_vss_all(), true, igraph_weights());
    val data = val::object();
    return from_real_vector(
        "Betweenness Centrality", betweenness.vec(), betweenness.max(), data);
}

val closeness_centrality(void)
{
    IGraphVector closeness;
    igraph_closeness(&globalGraph, closeness.vec(), NULL, NULL, igraph_vss_all(), IGRAPH_OUT, igraph_weights(), true);
    val data = val::object();
    return from_real_vector(
        "Closeness Centrality", closeness.vec(), closeness.max_nonan(), data);
}

val degree_centrality(void)
{
    IGraphVectorInt degrees;
    // Total degree (in + out) for directed graphs: "edges connected to a node".
    igraph_degree(&globalGraph, degrees.vec(), igraph_vss_all(), IGRAPH_ALL, IGRAPH_NO_LOOPS);

    const size_t n = degrees.size();
    std::vector<double> scores(n);
    for (size_t v = 0; v < n; ++v)
        scores[v] = degrees.at(v);

    val data = val::object();
    return make_centrality_result(
        "Degree Centrality", scores.data(), n, degrees.max(), data);
}

// Eigenvector centrality by power iteration on (A + I), matching igraph's
// conventions: undirected -> x_v = sum_u A_uv x_u (self-loops counted twice),
// directed -> in-edges, x_v = sum_{u->v} w_uv x_u. Result scaled to max = 1.
// For a DAG igraph returns 1 for sink vertices (out-degree 0) and 0 elsewhere,
// with eigenvalue 0; we replicate that special case.
static void power_iteration_eigenvector(IGraphVector &out, igraph_real_t &eigenvalue)
{
    const igraph_integer_t n = igraph_vcount(&globalGraph);
    const igraph_integer_t m = igraph_ecount(&globalGraph);
    const bool directed = igraph_is_directed(&globalGraph);
    const igraph_vector_t *w = igraph_weights();

    std::vector<double> x(n, 1.0), y(n, 0.0);
    eigenvalue = 0;

    if (n == 0)
        return;

    if (m == 0)
    {
        for (igraph_integer_t v = 0; v < n; ++v)
            out.push_back(1.0);
        return;
    }

    if (directed)
    {
        igraph_bool_t is_dag = false;
        igraph_is_dag(&globalGraph, &is_dag);
        if (is_dag)
        {
            IGraphVectorInt outdeg;
            igraph_degree(&globalGraph, outdeg.vec(), igraph_vss_all(), IGRAPH_OUT, IGRAPH_LOOPS);
            for (igraph_integer_t v = 0; v < n; ++v)
                out.push_back(outdeg.at(v) == 0 ? 1.0 : 0.0);
            return;
        }
    }

    std::vector<igraph_integer_t> from(m), to(m);
    for (igraph_integer_t e = 0; e < m; ++e)
    {
        igraph_integer_t f, t;
        igraph_edge(&globalGraph, e, &f, &t);
        from[e] = f;
        to[e] = t;
    }

    // Start from the degree vector (as igraph does) so components without any
    // edges do not dominate the start vector.
    for (igraph_integer_t e = 0; e < m; ++e)
    {
        double we = w ? VECTOR(*w)[e] : 1.0;
        x[to[e]] += we;
        if (!directed)
            x[from[e]] += we;
    }

    double lambda_shifted = 0;
    const int max_iter = 10000;
    const double tol = 1e-12;
    for (int iter = 0; iter < max_iter; ++iter)
    {
        // y = (A + I) x
        for (igraph_integer_t v = 0; v < n; ++v)
            y[v] = x[v];
        for (igraph_integer_t e = 0; e < m; ++e)
        {
            double we = w ? VECTOR(*w)[e] : 1.0;
            y[to[e]] += we * x[from[e]];
            if (!directed)
                y[from[e]] += we * x[to[e]];
        }

        double maxv = 0;
        for (igraph_integer_t v = 0; v < n; ++v)
            maxv = std::max(maxv, std::fabs(y[v]));
        if (maxv == 0)
            break;

        double diff = 0;
        for (igraph_integer_t v = 0; v < n; ++v)
        {
            double nv = y[v] / maxv;
            diff = std::max(diff, std::fabs(nv - x[v]));
            x[v] = nv;
        }
        lambda_shifted = maxv; // x was max-normalised, so ||(A+I)x||_inf -> lambda + 1
        if (diff < tol)
            break;
    }

    eigenvalue = lambda_shifted - 1.0;
    for (igraph_integer_t v = 0; v < n; ++v)
        out.push_back(std::fabs(x[v]) < 1e-15 ? 0.0 : x[v]);
}

val eigenvector_centrality(void)
{
    IGraphVector evs;
    igraph_real_t value;
    // NOTE: igraph_eigenvector_centrality() goes through igraph's bundled
    // ARPACK, whose f2c string helpers (s_copy / s_cat) are linked with a
    // mismatched signature under Emscripten; wasm-ld turns those calls into
    // `unreachable` traps, so every call crashed. We compute the same quantity
    // (igraph semantics, scaled so that max = 1) with power iteration instead.
    power_iteration_eigenvector(evs, value);

    std::stringstream stream;
    stream << std::fixed << std::setprecision(2) << value;
    val data = val::object();
    data.set("eigenvalue", std::stod(stream.str()));
    return from_real_vector("Eigenvector Centrality", evs.vec(), evs.max(), data);
}

val harmonic_centrality(void)
{
    IGraphVector scores;
    igraph_harmonic_centrality(&globalGraph, scores.vec(), igraph_vss_all(), IGRAPH_OUT, igraph_weights(), true);
    val data = val::object();
    return from_real_vector("Harmonic Centrality", scores.vec(), scores.max(), data);
}

val strength(void)
{
    IGraphVector strengths;
    // Sum of weights of all incident edges (in + out for directed graphs).
    igraph_strength(&globalGraph, strengths.vec(), igraph_vss_all(), IGRAPH_ALL, IGRAPH_NO_LOOPS, igraph_weights());
    val data = val::object();
    return from_real_vector("Strength Centrality", strengths.vec(), strengths.max(), data);
}

val pagerank(igraph_real_t damping)
{
    igraph_real_t value;
    IGraphVector vec;

    std::stringstream stream;
    stream << std::fixed << std::setprecision(4) << damping;
    igraph_pagerank(
        &globalGraph,
        IGRAPH_PAGERANK_ALGO_PRPACK,
        vec.vec(),
        &value,
        igraph_vss_all(),
        IGRAPH_DIRECTED,
        damping,
        igraph_weights(),
        NULL);

    val data = val::object();
    data.set("damping", stream.str());
    return from_real_vector("PageRank", vec.vec(), vec.max(), data);
}
