#include "../graph.h"
#include "../typed_arrays.h"
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <vector>

// Keep in sync with MISSING_EDGE_TOP_N in src/features/visualizer/result-caps.ts
static const int MISSING_EDGE_TOP_N = 200;

val vertices_are_adjacent(igraph_integer_t src, igraph_integer_t tar)
{
    igraph_bool_t res;
    bool hasWeights = VECTOR(globalWeights) != NULL;

    igraph_are_connected(&globalGraph, src, tar, &res);

    val result = val::object();
    val colorMap = val::object();
    val data = val::object();
    data.set("algorithm", "Check Adjacency");

    data.set("source", igraph_get_name(src));
    data.set("target", igraph_get_name(tar));
    colorMap.set(src, 1);
    colorMap.set(tar, 1);

    if (res)
    {
        std::string linkId = std::to_string(src) + '-' + std::to_string(tar);
        colorMap.set(linkId, 1);
        if (hasWeights)
        {
            igraph_integer_t eid;
            igraph_get_eid(&globalGraph, &eid, src, tar, true, 0);
            double weight = VECTOR(globalWeights)[eid];
            data.set("weight", weight);
        }
    }

    data.set("adjacent", res);
    result.set("colorMap", colorMap);
    result.set("mode", MODE_COLOR_SHADE_DEFAULT);
    result.set("data", data);
    return result;
}

val jaccard_similarity(val js_vs_list)
{
    IGraphVectorInt vs_list;
    IGraphMatrix m;
    igraph_vs_t vs;

    const size_t count = js_vs_list["length"].as<size_t>();
    std::vector<int32_t> node_ids(count);
    for (size_t i = 0; i < count; i++)
    {
        igraph_integer_t nodeId = js_vs_list[i].as<igraph_integer_t>();
        node_ids[i] = static_cast<int32_t>(nodeId);
        vs_list.push_back(nodeId);
    }

    igraph_vs_vector(&vs, vs_list.vec());
    igraph_similarity_jaccard(&globalGraph, m.mat(), vs, IGRAPH_OUT, false);

    const long rows = m.nrows();
    const long cols = m.ncols();
    std::vector<double> matrix(static_cast<size_t>(rows * cols));
    double max_similarity = -1.0;
    int max_i = 0;
    int max_j = 0;
    for (long i = 0; i < rows; i++)
    {
        for (long j = 0; j < cols; j++)
        {
            double similarity = m.get(static_cast<int>(i), static_cast<int>(j));
            matrix[static_cast<size_t>(i * cols + j)] = similarity;
            if (similarity > max_similarity && i != j)
            {
                max_similarity = similarity;
                max_i = static_cast<int>(i);
                max_j = static_cast<int>(j);
            }
        }
    }

    val data = val::object();
    data.set("algorithm", "Jaccard Similarity");
    data.set("nodeIds", copyInt32(node_ids.data(), node_ids.size()));
    data.set("matrix", copyFloat64(matrix.data(), matrix.size()));
    data.set("maxI", max_i);
    data.set("maxJ", max_j);
    data.set("maxSimilarity", max_similarity < 0 ? 0 : max_similarity);

    val result = val::object();
    result.set("mode", MODE_COLOR_SHADE_DEFAULT);
    result.set("data", data);
    igraph_vs_destroy(&vs);
    return result;
}

val topological_sort(void)
{
    igraph_bool_t isDAG;
    igraph_is_dag(&globalGraph, &isDAG);
    if (!isDAG)
        throw std::runtime_error("This graph is not a Directed Acyclic Graph (DAG) and cannot be topologically sorted.");

    IGraphVectorInt order;
    igraph_topological_sorting(&globalGraph, order.vec(), IGRAPH_OUT);

    val result = val::object();
    val colorMap = val::object();
    val data = val::object();
    data.set("algorithm", "Topological Sort");

    val nodeOrder = val::array();

    // Node colors will get lighter colours (lower freq values) which will be scaled
    std::unordered_map<int, int> fm;
    int current_fm_value = order.size();
    for (igraph_integer_t v = 0; v < order.size(); v++)
    {
        igraph_integer_t nodeId = order.at(v);
        nodeOrder.set(v, nodeId);
        fm[nodeId] = current_fm_value--;
    }
    frequenciesToColorMap(fm, colorMap);

    result.set("colorMap", colorMap);
    result.set("mode", MODE_COLOR_SHADE_DEFAULT);
    data.set("order", nodeOrder);
    result.set("data", data);
    return result;
}

val diameter(void)
{
    igraph_real_t diameter;
    igraph_integer_t src, tar;
    IGraphVectorInt vPath, ePath;
    bool hasWeights = VECTOR(globalWeights) != NULL;
    igraph_diameter_dijkstra(&globalGraph, igraph_weights(), &diameter, &src, &tar, vPath.vec(), ePath.vec(), true, true);

    val result = val::object();
    val colorMap = val::object();
    val data = val::object();
    data.set("algorithm", "Diameter");

    data.set("source", igraph_get_name(src));
    data.set("target", igraph_get_name(tar));
    data.set("weighted", hasWeights);
    data.set("diameter", diameter);

    val path = val::array();
    for (int i = 0; i < vPath.size(); ++i)
    {
        int node = vPath.at(i);
        std::string nodeId = std::to_string(node);
        colorMap.set(nodeId, 0.5);

        if (i > 0)
        {
            std::string linkId = std::to_string(vPath.at(i - 1)) + '-' + nodeId;
            colorMap.set(linkId, 1);

            val link = val::object();
            link.set("from", igraph_get_name(vPath.at(i - 1)));
            link.set("to", igraph_get_name(node));

            int weight_index = ePath.at(i - 1);
            if (hasWeights)
            {
                link.set("weight", VECTOR(globalWeights)[weight_index]);
            };
            path.set(i - 1, link);
        }
    }
    colorMap.set(src, 1);
    colorMap.set(tar, 1);

    result.set("colorMap", colorMap);
    result.set("mode", MODE_COLOR_SHADE_DEFAULT);
    data.set("path", path);
    result.set("data", data);
    return result;
}

val eulerian_path(void)
{
    val result = val::object();
    val colorMap = val::object();
    val data = val::object();
    data.set("algorithm", "Eulerian Path");
    data.set("hasPath", false);

    igraph_bool_t hasPath = false;
    igraph_bool_t hasCycle = false;
    igraph_is_eulerian(&globalGraph, &hasPath, &hasCycle);
    if (!hasPath)
    {
        data.set("message", "This graph does not have an Eulerian path.");
        data.set("start", "N/A");
        data.set("end", "N/A");
        data.set("path", val::array());
        result.set("colorMap", colorMap);
        result.set("mode", MODE_COLOR_SHADE_DEFAULT);
        result.set("data", data);
        return result;
    }

    IGraphVectorInt vPath, ePath;
    bool hasWeights = VECTOR(globalWeights) != NULL;
    igraph_eulerian_path(&globalGraph, ePath.vec(), vPath.vec());
    data.set("hasPath", true);
    if (vPath.size() == 0)
    {
        data.set("message", "Graph has no edges; Eulerian path is empty.");
        data.set("start", "N/A");
        data.set("end", "N/A");
        data.set("path", val::array());
        result.set("colorMap", colorMap);
        result.set("mode", MODE_COLOR_SHADE_DEFAULT);
        result.set("data", data);
        return result;
    }

    val path = val::array();
    for (int i = 0; i + 1 < (int)vPath.size(); ++i)
    {
        int src = vPath.at(i);
        int tar = vPath.at(i + 1);
        std::string linkId = std::to_string(src) + '-' + std::to_string(tar);
        colorMap.set(linkId, 1);

        val link = val::object();
        link.set("from", igraph_get_name(src));
        link.set("to", igraph_get_name(tar));
        if (hasWeights && (size_t)i < ePath.size())
            link.set("weight", VECTOR(globalWeights)[ePath.at(i)]);
        path.set(i, link);
    }
    colorMap.set(vPath.at(0), 1);
    colorMap.set(vPath.at(vPath.size() - 1), 1);
    data.set("start", igraph_get_name(vPath.at(0)));
    data.set("end", igraph_get_name(vPath.at(vPath.size() - 1)));

    result.set("colorMap", colorMap);
    result.set("mode", MODE_COLOR_SHADE_DEFAULT);
    data.set("path", path);
    result.set("data", data);
    return result;
}

val eulerian_circuit(void)
{
    val result = val::object();
    val colorMap = val::object();
    val data = val::object();
    data.set("algorithm", "Eulerian Circuit");
    data.set("hasCircuit", false);

    igraph_bool_t hasPath = false;
    igraph_bool_t hasCircuit = false;
    igraph_is_eulerian(&globalGraph, &hasPath, &hasCircuit);
    if (!hasCircuit)
    {
        if (hasPath)
        {
            data.set("message", "This graph has an Eulerian path but does not have an Eulerian circuit.");
        }
        else
        {
            data.set("message", "This graph does not have an Eulerian circuit.");
        }
        data.set("path", val::array());
        result.set("colorMap", colorMap);
        result.set("mode", MODE_COLOR_SHADE_DEFAULT);
        result.set("data", data);
        return result;
    }

    IGraphVectorInt vPath, ePath;
    bool hasWeights = VECTOR(globalWeights) != NULL;
    igraph_eulerian_cycle(&globalGraph, ePath.vec(), vPath.vec());
    data.set("hasCircuit", true);
    if (vPath.size() == 0)
    {
        // Must return early: `vPath.size() - 1` below underflows (size_t).
        data.set("message", "Graph has no edges; Eulerian circuit is empty.");
        data.set("path", val::array());
        result.set("colorMap", colorMap);
        result.set("mode", MODE_COLOR_SHADE_DEFAULT);
        result.set("data", data);
        return result;
    }

    val path = val::array();
    for (int i = 0; i + 1 < (int)vPath.size(); ++i)
    {
        int src = vPath.at(i);
        int tar = vPath.at(i + 1);
        std::string linkId = std::to_string(src) + '-' + std::to_string(tar);
        colorMap.set(linkId, 1);

        val link = val::object();
        link.set("from", igraph_get_name(src));
        link.set("to", igraph_get_name(tar));
        if (hasWeights && (size_t)i < ePath.size())
            link.set("weight", VECTOR(globalWeights)[ePath.at(i)]);
        path.set(i, link);
    }

    result.set("colorMap", colorMap);
    result.set("mode", MODE_COLOR_SHADE_DEFAULT);
    data.set("path", path);
    result.set("data", data);
    return result;
}

val missing_edge_prediction_default_values(void)
{
    int num_nodes = igraph_vcount(&globalGraph);
    int num_edges = igraph_ecount(&globalGraph);
    int num_samples, num_bins;
    val result = val::object();

    if (num_nodes < 100)
    {
        num_samples = 500;
        num_bins = 10;
        result.set("graphSize", "small");
    }
    else if (num_nodes <= 1000)
    {
        num_samples = 1000 + (num_edges / 100); // slightly increase based on edge size
        num_bins = 25;
        result.set("graphSize", "medium");
    }
    else
    {
        num_samples = 5000 + (num_edges / 50);
        num_bins = 50 + (num_edges / 200);
        result.set("graphSize", "large");
    }

    result.set("numSamples", num_samples);
    result.set("numBins", num_bins);
    return result;
}

val missing_edge_prediction(int numSamples, int numBins)
{
    igraph_hrg_t hrg;
    IGraphVectorInt predicted_edges;
    IGraphVector probabilities;

    // fit the hrg model to the global graph
    igraph_hrg_init(&hrg, 0);
    igraph_hrg_fit(&globalGraph, &hrg, false, 0);

    // predict missing edges
    // start=true: continue from the HRG fitted above instead of re-fitting from scratch.
    igraph_hrg_predict(&globalGraph, predicted_edges.vec(), probabilities.vec(), &hrg, true, numSamples, numBins);

    struct Predicted
    {
        int32_t src;
        int32_t tar;
        double prob;
    };
    std::vector<Predicted> kept;
    int edgeIndex = 0;
    for (int i = 0; i + 1 < predicted_edges.size(); i += 2)
    {
        if (edgeIndex >= probabilities.size())
            break;
        igraph_real_t prob = probabilities.at(edgeIndex);
        edgeIndex++;
        if (prob < 0.5)
            continue;
        kept.push_back(Predicted{
            static_cast<int32_t>(predicted_edges.at(i)),
            static_cast<int32_t>(predicted_edges.at(i + 1)),
            prob});
    }

    const int totalCount = static_cast<int>(kept.size());
    const auto byProb = [](const Predicted &a, const Predicted &b)
    { return a.prob > b.prob; };
    if (totalCount > MISSING_EDGE_TOP_N)
    {
        std::partial_sort(kept.begin(), kept.begin() + MISSING_EDGE_TOP_N, kept.end(), byProb);
        kept.resize(MISSING_EDGE_TOP_N);
    }
    else
    {
        std::sort(kept.begin(), kept.end(), byProb);
    }

    std::vector<int32_t> from(kept.size());
    std::vector<int32_t> to(kept.size());
    std::vector<double> prob(kept.size());
    for (size_t i = 0; i < kept.size(); ++i)
    {
        from[i] = kept[i].src;
        to[i] = kept[i].tar;
        prob[i] = kept[i].prob;
    }

    val data = val::object();
    data.set("algorithm", "HRG Missing Edge Prediction");
    data.set("from", copyInt32(from.data(), from.size()));
    data.set("to", copyInt32(to.data(), to.size()));
    data.set("prob", copyFloat64(prob.data(), prob.size()));
    data.set("totalCount", totalCount);

    val result = val::object();
    result.set("mode", MODE_COLOR_SHADE_DEFAULT);
    result.set("data", data);
    igraph_hrg_destroy(&hrg);
    return result;
}