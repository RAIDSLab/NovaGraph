#include "../graph.h"
#include "../typed_arrays.h"
#include <cmath>
#include <cstdint>
#include <iostream>
#include <map>
#include <string>
#include <vector>

void throw_error_if_directed(const std::string &algorithm)
{
    if (igraph_is_directed(&globalGraph))
    {
        std::string message = "The " + algorithm + " algorithm does not support directed graphs";
        throw std::runtime_error(message);
    }
}

void throw_error_if_undirected(const std::string &algorithm)
{
    if (!igraph_is_directed(&globalGraph))
    {
        std::string message = "The " + algorithm + " algorithm does not support undirected graphs";
        throw std::runtime_error(message);
    }
}

static val copy_membership(const igraph_vector_int_t *vec)
{
    const size_t n = static_cast<size_t>(igraph_vector_int_size(vec));
    std::vector<int32_t> tmp(n);
    for (size_t i = 0; i < n; ++i)
        tmp[i] = static_cast<int32_t>(VECTOR(*vec)[i]);
    return copyInt32(tmp.data(), tmp.size());
}

static val membership_result(const char *algorithm, IGraphVectorInt &membership, val data)
{
    data.set("algorithm", std::string(algorithm));
    val result = val::object();
    result.set("membership", copy_membership(membership.vec()));
    result.set("mode", MODE_RAINBOW);
    result.set("data", data);
    return result;
}

val louvain(igraph_real_t resolution)
{
    IGraphVectorInt membership;
    IGraphVector modularity;
    igraph_real_t modularity_metric;
    std::stringstream stream;

    throw_error_if_directed("Louvain");
    igraph_community_multilevel(&globalGraph, igraph_weights(), resolution, membership.vec(), NULL, modularity.vec());
    // Report standard (resolution = 1) modularity so it is comparable across runs.
    igraph_modularity(&globalGraph, membership.vec(), igraph_weights(), 1.0, IGRAPH_DIRECTED, &modularity_metric);

    val data = val::object();
    stream << std::fixed << std::setprecision(2) << modularity_metric;
    data.set("modularity", std::stod(stream.str()));
    return membership_result("Louvain Community Detection", membership, data);
}

val leiden(igraph_real_t resolution)
{
    igraph_integer_t n_iterations = 100;
    IGraphVectorInt membership;
    igraph_real_t quality, modularity_metric;
    std::stringstream stream, stream2;

    throw_error_if_directed("Leiden");

    // igraph's C Leiden optimises CPM when node_weights == NULL (every node
    // weight = 1), which with resolution ~1 yields singleton communities.
    // To optimise modularity, igraph documents: node weights = (weighted)
    // degree and resolution = gamma / (2m).
    IGraphVector node_strength;
    igraph_strength(&globalGraph, node_strength.vec(), igraph_vss_all(), IGRAPH_ALL, IGRAPH_LOOPS, igraph_weights());
    igraph_real_t two_m = igraph_vector_sum(node_strength.vec());
    igraph_real_t leiden_resolution = two_m > 0 ? resolution / two_m : resolution;

    igraph_community_leiden(&globalGraph, igraph_weights(), node_strength.vec(), leiden_resolution, 0.01, false, n_iterations, membership.vec(), NULL, &quality);
    // Report standard (resolution = 1) modularity so it is comparable across runs.
    igraph_modularity(&globalGraph, membership.vec(), igraph_weights(), 1.0, IGRAPH_DIRECTED, &modularity_metric);

    val data = val::object();
    stream << std::fixed << std::setprecision(2) << modularity_metric;
    data.set("modularity", std::stod(stream.str()));
    stream2 << std::fixed << std::setprecision(2) << quality;
    data.set("quality", std::stod(stream2.str()));
    return membership_result("Leiden Community Detection", membership, data);
}

val fast_greedy(void)
{
    IGraphVectorInt membership;
    IGraphVector modularity;
    std::stringstream stream;

    throw_error_if_directed("Fast-Greedy");

    // Fast-greedy rejects multigraphs (e.g. a directed graph with A->B and
    // B->A, viewed as undirected). Collapse parallel edges into one edge whose
    // weight is the sum, which preserves the modularity of every partition.
    igraph_t simple;
    igraph_copy(&simple, &globalGraph);
    {
        IGraphVector w;
        igraph_integer_t m = igraph_ecount(&globalGraph);
        igraph_vector_t *gw = igraph_weights();
        for (igraph_integer_t e = 0; e < m; ++e)
            w.push_back(gw ? VECTOR(*gw)[e] : 1.0);
        igraph_cattribute_EAN_setv(&simple, "weight", w.vec());
    }
    igraph_attribute_combination_t comb;
    igraph_attribute_combination(&comb,
                                 "weight", IGRAPH_ATTRIBUTE_COMBINE_SUM,
                                 "", IGRAPH_ATTRIBUTE_COMBINE_IGNORE,
                                 IGRAPH_NO_MORE_ATTRIBUTES);
    igraph_simplify(&simple, true, false, &comb);
    igraph_attribute_combination_destroy(&comb);

    IGraphVector simple_weights;
    igraph_cattribute_EANV(&simple, "weight", igraph_ess_all(IGRAPH_EDGEORDER_ID), simple_weights.vec());
    try
    {
        igraph_community_fastgreedy(&simple, simple_weights.vec(), NULL, modularity.vec(), membership.vec());
    }
    catch (...)
    {
        igraph_destroy(&simple);
        throw;
    }
    igraph_destroy(&simple);

    val data = val::object();
    stream << std::fixed << std::setprecision(2) << modularity.max();
    data.set("modularity", std::stod(stream.str()));
    return membership_result("Fast-Greedy Community Detection", membership, data);
}

val label_propagation(void)
{
    IGraphVectorInt membership;
    igraph_community_label_propagation(&globalGraph, membership.vec(), IGRAPH_OUT, igraph_weights(), NULL, NULL);

    val data = val::object();
    return membership_result("Label Propagation", membership, data);
}

val local_clustering_coefficient(void)
{
    IGraphVector res;
    igraph_transitivity_local_undirected(&globalGraph, res.vec(), igraph_vss_all(), IGRAPH_TRANSITIVITY_ZERO);

    // Global clustering coefficient (transitivity) = 3 * triangles / connected triples.
    igraph_real_t global_transitivity = 0;
    igraph_transitivity_undirected(&globalGraph, &global_transitivity, IGRAPH_TRANSITIVITY_ZERO);
    // Average of the local coefficients (nodes with degree < 2 count as 0).
    igraph_real_t average_coefficient = 0;
    igraph_transitivity_avglocal_undirected(&globalGraph, &average_coefficient, IGRAPH_TRANSITIVITY_ZERO);
    const size_t n = res.size();
    std::vector<double> scores(n);
    double max_value = 0;
    for (size_t v = 0; v < n; ++v)
    {
        double value = res.at(v);
        scores[v] = value;
        if (!std::isnan(value) && value > max_value)
            max_value = value;
    }

    std::vector<float> colors(n);
    for (size_t v = 0; v < n; ++v)
    {
        double value = scores[v];
        if (std::isnan(value) || max_value == 0)
            colors[v] = std::nanf("");
        else
            colors[v] = static_cast<float>(value / max_value);
    }

    std::stringstream stream;
    stream << std::fixed << std::setprecision(4) << global_transitivity;
    val data = val::object();
    data.set("algorithm", "Local Clustering Coefficient");
    data.set("global_coefficient", std::stod(stream.str()));
    std::stringstream stream2;
    stream2 << std::fixed << std::setprecision(4) << average_coefficient;
    data.set("average_coefficient", std::stod(stream2.str()));

    val result = val::object();
    result.set("scores", copyFloat64(scores.data(), n));
    result.set("nodeColor", copyFloat32(colors.data(), n));
    result.set("mode", MODE_COLOR_SHADE_DEFAULT);
    result.set("data", data);
    return result;
}

val k_core(int k)
{
    IGraphVectorInt coreness, vertices_to_keep;
    igraph_coreness(&globalGraph, coreness.vec(), IGRAPH_OUT);

    for (igraph_integer_t v = 0; v < coreness.size(); ++v)
    {
        if (coreness.at(v) >= k)
        {
            vertices_to_keep.push_back(v);
        }
    }

    std::map<igraph_integer_t, igraph_integer_t> original_ids;
    for (int i = 0; i < vertices_to_keep.size(); i++)
    {
        original_ids[i] = vertices_to_keep.at(i);
    }

    igraph_t subgraph;
    igraph_vs_t vs;
    igraph_vs_vector(&vs, vertices_to_keep.vec());
    igraph_induced_subgraph(&globalGraph, &subgraph, vs, IGRAPH_SUBGRAPH_AUTO);

    val result = val::object();
    val colorMap = val::object();
    val data = val::object();
    data.set("algorithm", "K-Core Detection");

    for (igraph_integer_t e = 0; e < igraph_ecount(&subgraph); ++e)
    {
        igraph_integer_t from, to;
        igraph_edge(&subgraph, e, &from, &to);

        int from_id = original_ids[from];
        int to_id = original_ids[to];

        std::string linkId = std::to_string(from_id) + "-" + std::to_string(to_id);
        colorMap.set(linkId, 1);
        colorMap.set(from_id, 0.5);
        colorMap.set(to_id, 0.5);
    }

    val cores = val::array();
    for (igraph_integer_t i = 0; i < vertices_to_keep.size(); ++i)
    {
        igraph_integer_t v = vertices_to_keep.at(i);
        cores.set(i, v); // dense array (was indexed by vertex id -> holes)
    }
    data.set("cores", cores);
    data.set("k", k);
    data.set("max_coreness", coreness.max());
    result.set("colorMap", colorMap);
    result.set("mode", MODE_COLOR_SHADE_DEFAULT);
    result.set("data", data);

    igraph_destroy(&subgraph);
    igraph_vs_destroy(&vs);
    return result;
}

val triangles(void)
{
    IGraphVectorInt res;

    igraph_list_triangles(&globalGraph, res.vec());

    val result = val::object();
    val colorMap = val::object();
    val data = val::object();
    data.set("algorithm", "Triangle Count");

    val triangles = val::array();
    int id = 1;
    for (igraph_integer_t v = 0; v < res.size(); v += 3)
    {
        val t = val::object();
        t.set("node1", igraph_get_name(res.at(v)));
        t.set("node2", igraph_get_name(res.at(v + 1)));
        t.set("node3", igraph_get_name(res.at(v + 2)));
        t.set("id", id++);
        triangles.call<void>("push", t);

        colorMap.set(res.at(v), 0.5);
        colorMap.set(res.at(v + 1), 0.5);
        colorMap.set(res.at(v + 2), 0.5);

        std::string linkId1 = std::to_string(res.at(v)) + "-" + std::to_string(res.at(v + 1));
        std::string linkId2 = std::to_string(res.at(v + 1)) + "-" + std::to_string(res.at(v + 2));
        std::string linkId3 = std::to_string(res.at(v + 2)) + "-" + std::to_string(res.at(v));
        colorMap.set(linkId1, 1);
        colorMap.set(linkId2, 1);
        colorMap.set(linkId3, 1);
    }

    data.set("triangles", triangles);
    result.set("colorMap", colorMap);
    result.set("mode", MODE_COLOR_SHADE_DEFAULT);
    result.set("data", data);
    return result;
}

val connected_components(igraph_connectedness_t mode)
{
    IGraphVectorInt membership;
    igraph_connected_components(&globalGraph, membership.vec(), NULL, NULL, mode);

    val data = val::object();
    const char *name = mode == IGRAPH_STRONG
                           ? "Strongly Connected Components"
                           : "Weakly Connected Components";
    return membership_result(name, membership, data);
}

val strongly_connected_components(void)
{
    return connected_components(IGRAPH_STRONG);
}

val weakly_connected_components(void)
{
    return connected_components(IGRAPH_WEAK);
}
