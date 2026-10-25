#include "../graph.h"
#include "../typed_arrays.h"
#include <cmath>
#include <vector>

#define MIN_SCALE 5
#define MAX_SCALE 30

static double scaleCentrality(double centrality, double max_centrality)
{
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
    igraph_closeness(&globalGraph, closeness.vec(), NULL, NULL, igraph_vss_all(), IGRAPH_OUT, NULL, true);
    val data = val::object();
    return from_real_vector(
        "Closeness Centrality", closeness.vec(), closeness.max_nonan(), data);
}

val degree_centrality(void)
{
    IGraphVectorInt degrees;
    igraph_degree(&globalGraph, degrees.vec(), igraph_vss_all(), IGRAPH_OUT, IGRAPH_NO_LOOPS);

    const size_t n = degrees.size();
    std::vector<double> scores(n);
    for (size_t v = 0; v < n; ++v)
        scores[v] = degrees.at(v);

    val data = val::object();
    return make_centrality_result(
        "Degree Centrality", scores.data(), n, degrees.max(), data);
}

val eigenvector_centrality(void)
{
    IGraphVector evs;
    igraph_real_t value;
    igraph_eigenvector_centrality(&globalGraph, evs.vec(), &value, IGRAPH_DIRECTED, false, igraph_weights(), NULL);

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
    igraph_strength(&globalGraph, strengths.vec(), igraph_vss_all(), IGRAPH_OUT, IGRAPH_NO_LOOPS, igraph_weights());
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
