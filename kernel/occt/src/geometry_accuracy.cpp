#include <BRepBndLib.hxx>
#include <BRepExtrema_DistShapeShape.hxx>
#include <BRep_Tool.hxx>
#include <TopExp.hxx>
#include <TopoDS.hxx>

#include <internal/geometry_feature_support.hpp>

#include <limits>

namespace occccad::kernel::detail::geometry_features {
namespace {
// Reserve at least half the clearance if both boundaries move. Avoid running
// an unbounded number of OCCT extrema searches for a crowded imported face.
double clearance_limit(const std::vector<TopoDS_Shape>& edges, double limit,
                       const std::function<void()>& check) {
    if (edges.size() > 256)
        return tolerance;
    std::vector<Bnd_Box> boxes(edges.size());
    for (size_t i = 0; i < edges.size(); ++i)
        BRepBndLib::Add(edges[i], boxes[i], false);
    unsigned searches = 0;
    for (size_t i = 0; i < edges.size(); ++i) {
        check();
        for (size_t j = 0; j < i; ++j) {
            if (boxes[i].Distance(boxes[j]) > 4 * limit)
                continue;
            TopoDS_Vertex a, b, c, d;
            TopExp::Vertices(TopoDS::Edge(edges[i]), a, b);
            TopExp::Vertices(TopoDS::Edge(edges[j]), c, d);
            if (a.IsNull() || b.IsNull() || c.IsNull() || d.IsNull())
                return tolerance;
            bool adjacent = false;
            for (const auto& first : {a, b})
                for (const auto& second : {c, d})
                    if (first.IsSame(second) ||
                        BRep_Tool::Pnt(first).Distance(BRep_Tool::Pnt(second)) <= tolerance)
                        adjacent = true;
            if (adjacent)
                continue;
            if (++searches > 128)
                return tolerance;
            BRepExtrema_DistShapeShape separation(edges[i], edges[j]);
            if (!separation.IsDone())
                return tolerance;
            limit = std::clamp(separation.Value() / 4, tolerance, limit);
        }
    }
    return limit;
}
}  // namespace
ModelingAccuracy modeling_accuracy(const GeometryFeatureSpec& spec,
                                   const std::vector<GeometryFeatureBuild>& inputs,
                                   const std::function<void()>& check) {
    double scale = std::numeric_limits<double>::infinity();
    double uncertainty = tolerance;
    auto extent = [&](const Bnd_Box& box) {
        if (box.IsVoid() || box.IsOpen())
            return;
        const double diagonal = box.CornerMin().Distance(box.CornerMax());
        if (diagonal > tolerance)
            scale = std::min(scale, diagonal);
    };
    for (const auto& input : inputs) {
        check();
        if (input.shape.IsNull())
            continue;
        for (const auto& edge : members(input.shape, TopAbs_EDGE)) {
            check();
            Bnd_Box box;
            BRepBndLib::Add(edge, box, false);
            extent(box);
            uncertainty = std::max(uncertainty, BRep_Tool::Tolerance(TopoDS::Edge(edge)));
        }
        for (const auto& vertex : members(input.shape, TopAbs_VERTEX))
            uncertainty = std::max(uncertainty, BRep_Tool::Tolerance(TopoDS::Vertex(vertex)));
    }
    for (size_t i = 1; i < spec.curve.points.size(); ++i) {
        const double spacing =
            point(spec.curve.points[i - 1].position).Distance(point(spec.curve.points[i].position));
        if (spacing > tolerance)
            scale = std::min(scale, spacing);
    }
    if (!std::isfinite(scale))
        return {tolerance, tolerance, tolerance};
    double ceiling = std::clamp(scale * 1e-3, tolerance, 0.01);
    // Only compare boundaries that should stay distinct. Edges from different
    // sheets may be the intended sewing pair; guard each sheet separately.
    if (spec.operation == "SURFACE_FILL" || spec.operation == "SURFACE_BOUNDARY" ||
        spec.operation == "SURFACE_BLEND") {
        std::vector<TopoDS_Shape> boundary;
        for (const auto& input : inputs) {
            const auto edges = members(input.shape, TopAbs_EDGE);
            boundary.insert(boundary.end(), edges.begin(), edges.end());
        }
        ceiling = clearance_limit(boundary, ceiling, check);
    } else if (spec.operation == "SURFACE_SEW" || spec.operation == "SURFACE_JOIN" ||
               spec.operation == "SURFACE_TRIM" || spec.operation == "SURFACE_MUTUAL_TRIM" ||
               spec.operation == "INTERSECTION" || spec.operation == "SURFACE_SWEEP") {
        for (const auto& input : inputs)
            for (const auto& face : members(input.shape, TopAbs_FACE))
                ceiling = clearance_limit(members(face, TopAbs_EDGE), ceiling, check);
    }
    return {std::clamp(uncertainty, tolerance, ceiling),
            std::clamp(std::max(scale * 1e-5, uncertainty), tolerance, ceiling), ceiling};
}
}  // namespace occccad::kernel::detail::geometry_features
