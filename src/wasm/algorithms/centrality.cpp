#include "../graph.h"
#include <iostream>
#include <string>
#include <cmath>
#include <algorithm>
#include <vector>

// For rendering on the frontend
#define MIN_SCALE 5
#define MAX_SCALE 30

double scaleCentrality(double centrality, double max_centrality)
{
    // All-zero (or empty) scores: avoid 0/0 = NaN sizes.
    if (!(max_centrality > 0) || isnan(centrality))
        return MIN_SCALE;
    double scaled = MIN_SCALE + (MAX_SCALE - MIN_SCALE) * (centrality / max_centrality);
    return scaled;
}

val betweenness_centrality(void)
{
    IGraphVector betweenness;
    igraph_betweenness(&globalGraph, betweenness.vec(), igraph_vss_all(), true, igraph_weights());

    double max_centrality = betweenness.max();
    val result = val::object();
    val sizeMap = val::object();
    val colorMap = val::object();
    val data = val::object();
    data.set("algorithm", "Betweenness Centrality");

    val centralities = val::array();
    for (igraph_integer_t v = 0; v < igraph_vcount(&globalGraph); ++v)
    {
        val c = val::object();
        double centrality = betweenness.at(v);
        double scaled_centrality = scaleCentrality(centrality, max_centrality);

        std::stringstream stream;
        stream << std::fixed << std::setprecision(2) << centrality;

        sizeMap.set(v, scaled_centrality);
        colorMap.set(v, 1);
        c.set("node", v);
        c.set("centrality", std::stod(stream.str()));
        centralities.set(v, c);
    }
    data.set("centralities", centralities);

    result.set("sizeMap", sizeMap);
    result.set("colorMap", colorMap);
    result.set("mode", MODE_SIZE_SCALAR);
    result.set("data", data);
    return result;
}

val closeness_centrality(void)
{
    IGraphVector closeness;

    igraph_closeness(&globalGraph, closeness.vec(), NULL, NULL, igraph_vss_all(), IGRAPH_OUT, igraph_weights(), true);

    double max_centrality = closeness.max_nonan();
    val result = val::object();
    val sizeMap = val::object();
    val colorMap = val::object();
    val data = val::object();
    data.set("algorithm", "Closeness Centrality");

    val centralities = val::array();
    for (igraph_integer_t v = 0; v < igraph_vcount(&globalGraph); ++v)
    {
        val c = val::object();
        double centrality = closeness.at(v);
        double scaled_centrality = scaleCentrality(isnan(centrality) ? 0 : centrality, max_centrality);

        std::stringstream stream;
        stream << std::fixed << std::setprecision(4) << centrality;

        sizeMap.set(v, scaled_centrality);
        colorMap.set(v, 1);
        c.set("node", v);
        c.set("centrality", std::stod(stream.str()));
        centralities.set(v, c);
    }
    data.set("centralities", centralities);

    result.set("sizeMap", sizeMap);
    result.set("colorMap", colorMap);
    result.set("mode", MODE_SIZE_SCALAR);
    result.set("data", data);
    return result;
}

val degree_centrality(void)
{
    IGraphVectorInt degrees;

    // Total degree (in + out) for directed graphs: "edges connected to a node".
    igraph_degree(&globalGraph, degrees.vec(), igraph_vss_all(), IGRAPH_ALL, IGRAPH_NO_LOOPS);

    double max_centrality = degrees.max();
    val result = val::object();
    val sizeMap = val::object();
    val colorMap = val::object();
    val data = val::object();
    data.set("algorithm", "Degree Centrality");

    val centralities = val::array();

    for (igraph_integer_t v = 0; v < degrees.size(); ++v)
    {
        val c = val::object();
        double centrality = degrees.at(v);
        double scaled_centrality = scaleCentrality(centrality, max_centrality);

        std::stringstream stream;
        stream << std::fixed << std::setprecision(2) << centrality;

        sizeMap.set(v, scaled_centrality);
        colorMap.set(v, 1);
        c.set("node", v);
        c.set("centrality", std::stod(stream.str()));
        centralities.set(v, c);
    }
    data.set("centralities", centralities);

    result.set("sizeMap", sizeMap);
    result.set("colorMap", colorMap);
    result.set("mode", MODE_SIZE_SCALAR);
    result.set("data", data);
    return result;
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

    double max_centrality = evs.max();
    val result = val::object();
    val sizeMap = val::object();
    val colorMap = val::object();
    val data = val::object();
    data.set("algorithm", "Eigenvector Centrality");

    std::stringstream stream;
    stream << std::fixed << std::setprecision(2) << value;
    data.set("eigenvalue", std::stod(stream.str()));

    val centralities = val::array();
    for (igraph_integer_t v = 0; v < evs.size(); ++v)
    {
        val c = val::object();
        double centrality = evs.at(v);
        double scaled_centrality = scaleCentrality(centrality, max_centrality);

        std::stringstream stream;
        stream << std::fixed << std::setprecision(4) << centrality;

        sizeMap.set(v, scaled_centrality);
        colorMap.set(v, 1);
        c.set("node", v);
        c.set("centrality", std::stod(stream.str()));
        centralities.set(v, c);
    }
    data.set("centralities", centralities);

    result.set("sizeMap", sizeMap);
    result.set("colorMap", colorMap);
    result.set("mode", MODE_SIZE_SCALAR);
    result.set("data", data);
    return result;
}

val harmonic_centrality(void)
{
    IGraphVector scores;

    igraph_harmonic_centrality(&globalGraph, scores.vec(), igraph_vss_all(), IGRAPH_OUT, igraph_weights(), true);

    double max_centrality = scores.max();
    val result = val::object();
    val sizeMap = val::object();
    val colorMap = val::object();
    val data = val::object();
    data.set("algorithm", "Harmonic Centrality");

    val centralities = val::array();
    for (igraph_integer_t v = 0; v < igraph_vcount(&globalGraph); ++v)
    {
        val c = val::object();
        double centrality = scores.at(v);
        double scaled_centrality = scaleCentrality(isnan(centrality) ? 0 : centrality, max_centrality);

        std::stringstream stream;
        stream << std::fixed << std::setprecision(4) << centrality;

        sizeMap.set(v, scaled_centrality);
        colorMap.set(v, 1);
        c.set("node", v);
        c.set("centrality", std::stod(stream.str()));
        centralities.set(v, c);
    }
    data.set("centralities", centralities);

    result.set("sizeMap", sizeMap);
    result.set("colorMap", colorMap);
    result.set("mode", MODE_SIZE_SCALAR);
    result.set("data", data);
    return result;
}

val strength(void)
{
    IGraphVector strengths;

    // Sum of weights of all incident edges (in + out for directed graphs).
    igraph_strength(&globalGraph, strengths.vec(), igraph_vss_all(), IGRAPH_ALL, IGRAPH_NO_LOOPS, igraph_weights());

    double max_centrality = strengths.max();
    val result = val::object();
    val sizeMap = val::object();
    val colorMap = val::object();
    val data = val::object();
    data.set("algorithm", "Strength Centrality");

    val centralities = val::array();
    for (igraph_integer_t v = 0; v < strengths.size(); ++v)
    {
        val c = val::object();
        double centrality = strengths.at(v);
        double scaled_centrality = scaleCentrality(centrality, max_centrality);

        std::stringstream stream;
        stream << std::fixed << std::setprecision(2) << centrality;

        sizeMap.set(v, scaled_centrality);
        colorMap.set(v, 1);
        c.set("node", v);
        c.set("centrality", std::stod(stream.str()));
        centralities.set(v, c);
    }
    data.set("centralities", centralities);

    result.set("sizeMap", sizeMap);
    result.set("colorMap", colorMap);
    result.set("mode", MODE_SIZE_SCALAR);
    result.set("data", data);
    return result;
}

val pagerank(igraph_real_t damping)
{
    igraph_real_t value;
    IGraphVector vec;

    std::stringstream stream;
    stream << std::fixed << std::setprecision(4) << damping;

    igraph_pagerank(&globalGraph, IGRAPH_PAGERANK_ALGO_PRPACK, vec.vec(), &value, igraph_vss_all(), IGRAPH_DIRECTED, damping, igraph_weights(), NULL);

    double max_centrality = vec.max();
    val result = val::object();
    val sizeMap = val::object();
    val colorMap = val::object();
    val data = val::object();
    data.set("algorithm", "PageRank");

    data.set("damping", stream.str());

    val centralities = val::array();
    for (igraph_integer_t v = 0; v < vec.size(); ++v)
    {
        val c = val::object();
        double centrality = vec.at(v);
        double scaled_centrality = scaleCentrality(centrality, max_centrality);

        std::stringstream stream;
        stream << std::fixed << std::setprecision(4) << centrality;

        sizeMap.set(v, scaled_centrality);
        colorMap.set(v, 1);
        c.set("node", v);
        c.set("centrality", std::stod(stream.str()));
        centralities.set(v, c);
    }
    data.set("centralities", centralities);

    result.set("sizeMap", sizeMap);
    result.set("colorMap", colorMap);
    result.set("mode", MODE_SIZE_SCALAR);
    result.set("data", data);
    return result;
}
