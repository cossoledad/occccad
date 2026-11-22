#include <internal/solid_material.hpp>
#include <BRepAdaptor_Curve.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepAlgoAPI_Check.hxx>
#include <BRepAlgoAPI_Defeaturing.hxx>
#include <BRepAlgoAPI_Common.hxx>
#include <BRepAlgoAPI_Cut.hxx>
#include <BRepAlgoAPI_Fuse.hxx>
#include <BRepBndLib.hxx>
#include <BRepBuilderAPI_Copy.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_MakePolygon.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepClass3d_SolidClassifier.hxx>
#include <BRepClass_FaceClassifier.hxx>
#include <BRepFilletAPI_MakeFillet.hxx>
#include <BRepGProp.hxx>
#include <BRepLib_CheckCurveOnSurface.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRepPrimAPI_MakeCylinder.hxx>
#include <BRepPrimAPI_MakeHalfSpace.hxx>
#include <BRepPrimAPI_MakePrism.hxx>
#include <BRepTools.hxx>
#include <BRep_Tool.hxx>
#include <Bnd_Box.hxx>
#include <GProp_GProps.hxx>
#include <Geom2d_Curve.hxx>
#include <Message_ProgressScope.hxx>
#include <ShapeFix_ShapeTolerance.hxx>
#include <ShapeUpgrade_UnifySameDomain.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopTools_ListIteratorOfListOfShape.hxx>
#include <TopoDS.hxx>

#include <internal/fillet_boundary.hpp>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <iostream>
#include <stdexcept>
#include <utility>

namespace occccad::kernel::detail {
Handle(BRepTools_History) fillet_history(const TopoDS_Shape& input, BRepFilletAPI_MakeFillet& algorithm) {
    TopTools_IndexedMapOfShape sources, members;
    TopExp::MapShapes(input, sources);
    TopExp::MapShapes(algorithm.Shape(), members);
    Handle(BRepTools_History) history = new BRepTools_History();
    for (int i = 1; i <= sources.Extent(); ++i) {
        const auto& source = sources(i);
        if (!BRepTools_History::IsSupportedType(source)) continue;
        // OCCT 7.9 fillet IsDeleted is true for many untouched edges/vertices.
        // Their exact TShapes still belong to the result. Feeding those false
        // tombstones into Merge loses the preceding isolation-copy relation.
        // This is topological identity, never geometric matching or rebinding.
        if (!members.Contains(source) && algorithm.IsDeleted(source)) history->Remove(source);
        for (TopTools_ListIteratorOfListOfShape it(algorithm.Modified(source)); it.More(); it.Next())
            history->AddModified(source, it.Value());
        for (TopTools_ListIteratorOfListOfShape it(algorithm.Generated(source)); it.More(); it.Next())
            history->AddGenerated(source, it.Value());
    }
    return history;
}

namespace {
constexpr double tolerance = 1e-7;
struct Stage {
    const char* name;
    std::chrono::steady_clock::time_point start = std::chrono::steady_clock::now();
    ~Stage() {
        std::clog << "fillet_boundary stage=" << name << " ms="
                  << std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() -
                                                               start)
                         .count()
                  << '\n';
    }
};
bool material_difference(const TopoDS_Shape& left, const TopoDS_Shape& right,
                         const Message_ProgressRange& progress = {}) {
    BRepAlgoAPI_Cut difference;
    TopTools_ListOfShape arguments, tools;
    arguments.Append(left);
    tools.Append(right);
    difference.SetArguments(arguments);
    difference.SetTools(tools);
    difference.SetNonDestructive(Standard_True);
    difference.Build(progress);
    if (progress.UserBreak())
        throw std::runtime_error("EVALUATION_CANCELLED");
    if (!difference.IsDone() || difference.HasErrors())
        throw std::runtime_error("FILLET_BOUNDARY_MATERIAL_CHECK_FAILED");
    return has_solid_material(difference.Shape());
}

gp_Dir normal(const TopoDS_Face& f) {
    auto n = BRepAdaptor_Surface(f).Plane().Axis().Direction();
    if (f.Orientation() == TopAbs_REVERSED)
        n.Reverse();
    return n;
}
bool convex_cylinder(const TopoDS_Face& face) {
    BRepAdaptor_Surface surface(face);
    gp_Pnt p;
    gp_Vec du, dv;
    surface.D1((surface.FirstUParameter() + surface.LastUParameter()) / 2,
               (surface.FirstVParameter() + surface.LastVParameter()) / 2, p, du, dv);
    auto outward = du.Crossed(dv);
    if (face.Orientation() == TopAbs_REVERSED)
        outward.Reverse();
    const auto cylinder = surface.Cylinder();
    gp_Vec radial(cylinder.Location(), p);
    radial -= gp_Vec(cylinder.Axis().Direction()) * radial.Dot(gp_Vec(cylinder.Axis().Direction()));
    return outward.Dot(radial) > 0;
}
void valid(const TopoDS_Shape& s, const char* stage) {
    if (s.IsNull() || !TopExp_Explorer(s, TopAbs_SOLID).More() || !has_solid_material(s))
        throw std::invalid_argument(std::string("FILLET_BOUNDARY_") + stage + "_NO_MATERIAL");
    if (!BRepCheck_Analyzer(s, Standard_True, Standard_False, Standard_True).IsValid())
        throw std::runtime_error(std::string("FILLET_BOUNDARY_") + stage + "_INVALID_SOLID");
}
double shape_tolerance(const TopoDS_Shape& shape) {
    double result = 0;
    for (TopExp_Explorer it(shape, TopAbs_VERTEX); it.More(); it.Next())
        result = std::max(result, BRep_Tool::Tolerance(TopoDS::Vertex(it.Current())));
    for (TopExp_Explorer it(shape, TopAbs_EDGE); it.More(); it.Next())
        result = std::max(result, BRep_Tool::Tolerance(TopoDS::Edge(it.Current())));
    return result;
}
// Track construction faces through the actual Boolean/copy/unify mappings.
// BRepTools_History composition can discard Generated when its original edge
// is also removed from another argument, so preserve this explicit relation.
using GeneratedFaces = std::vector<std::pair<TopoDS_Shape, TopoDS_Shape>>;
template <class Algorithm>
void transport_generated_faces(GeneratedFaces& faces, Algorithm& algorithm,
                               const TopoDS_Shape& result) {
    TopTools_IndexedMapOfShape members;
    TopExp::MapShapes(result, TopAbs_FACE, members);
    GeneratedFaces next;
    for (const auto& [source, face] : faces) {
        TopTools_ListOfShape candidates = algorithm.Modified(face);
        for (TopTools_ListIteratorOfListOfShape it(algorithm.Generated(face)); it.More(); it.Next())
            candidates.Append(it.Value());
        if (members.Contains(face))
            candidates.Append(face);
        for (TopTools_ListIteratorOfListOfShape it(candidates); it.More(); it.Next()) {
            if (it.Value().ShapeType() != TopAbs_FACE || !members.Contains(it.Value()))
                continue;
            if (std::none_of(next.begin(), next.end(), [&](const auto& v) {
                    return v.first.IsSame(source) && v.second.IsSame(it.Value());
                }))
                next.emplace_back(source, it.Value());
        }
    }
    faces = std::move(next);
}
void check_tolerance(const TopoDS_Shape& input, FilletBoundaryResult& result,
                     GeneratedFaces* generated = nullptr) {
    const double recorded = shape_tolerance(result.shape),
                 limit = std::max(1e-6, shape_tolerance(input) * 1.01);
    if (recorded <= limit)
        return;
    // OCCT can record conservative corner tolerances. Tightening is permitted
    // only after independent curve/surface and endpoint distance checks. This
    // neither moves geometry nor merges topology, and never raises a tolerance.
    double deviation = 0;
    for (TopExp_Explorer f(result.shape, TopAbs_FACE); f.More(); f.Next()) {
        for (TopExp_Explorer e(f.Current(), TopAbs_EDGE); e.More(); e.Next()) {
            const auto edge = TopoDS::Edge(e.Current());
            if (BRep_Tool::Degenerated(edge))
                continue;
            if (!BRep_Tool::SameParameter(edge) || !BRep_Tool::SameRange(edge))
                throw std::runtime_error("FILLET_BOUNDARY_PCURVE_PARAMETER_MISMATCH");
            BRepLib_CheckCurveOnSurface check(edge, TopoDS::Face(f.Current()));
            check.Perform();
            if (!check.IsDone())
                throw std::runtime_error("FILLET_BOUNDARY_PCURVE_CHECK_FAILED");
            deviation = std::max(deviation, check.MaxDistance());
            TopoDS_Vertex first, last;
            TopExp::Vertices(edge, first, last);
            BRepAdaptor_Curve curve(edge);
            if (!first.IsNull())
                deviation = std::max(
                    deviation, BRep_Tool::Pnt(first).Distance(curve.Value(curve.FirstParameter())));
            if (!last.IsNull())
                deviation = std::max(
                    deviation, BRep_Tool::Pnt(last).Distance(curve.Value(curve.LastParameter())));
        }
    }
    std::clog << "fillet_boundary stage=tolerance recorded=" << recorded
              << " deviation=" << deviation << " limit=" << limit << '\n';
    if (deviation > limit)
        throw std::runtime_error("FILLET_BOUNDARY_TOLERANCE_EXCEEDED");
    BRepBuilderAPI_Copy copy(result.shape, true, false);
    const auto tightened = copy.Shape();
    ShapeFix_ShapeTolerance().LimitTolerance(tightened, 0, limit, TopAbs_WIRE);
    valid(tightened, "TIGHTENED_TOLERANCE");
    TopTools_ListOfShape args;
    args.Append(result.shape);
    if (generated)
        transport_generated_faces(*generated, copy, tightened);
    result.history->Merge(args, copy);
    result.shape = tightened;
}
template <class Op>
TopoDS_Shape boolean_shape(const TopoDS_Shape& a, const TopoDS_Shape& b,
                           Handle(BRepTools_History) & history, const char* stage,
                           GeneratedFaces* generated = nullptr,
                           const Message_ProgressRange& progress = {}) {
    Stage timing{stage};
    Op op;
    TopTools_ListOfShape objects, tools;
    objects.Append(a);
    tools.Append(b);
    op.SetArguments(objects);
    op.SetTools(tools);
    op.SetNonDestructive(Standard_True);
    op.Build(progress);
    if (progress.UserBreak())
        throw std::runtime_error("EVALUATION_CANCELLED");
    if (!op.IsDone() || op.HasErrors())
        throw std::runtime_error(std::string("FILLET_BOUNDARY_") + stage + "_INTERSECTION_FAILED");
    TopTools_ListOfShape args;
    args.Append(a);
    args.Append(b);
    if (generated)
        transport_generated_faces(*generated, op, op.Shape());
    history->Merge(args, op);
    return op.Shape();
}
struct Plane {
    TopoDS_Face face;
    gp_Pln plane;
    gp_Dir outward;
    bool bounding;
};
struct Support {
    TopoDS_Shape edge;
    int first, second;
    gp_Pnt point, center, tangent1, tangent2;
    gp_Dir axis;
    bool convex;
};
TopoDS_Shape halfspace(const Plane& p, double offset, TopoDS_Face& boundary) {
    auto plane = p.plane;
    plane.SetLocation(plane.Location().Translated(gp_Vec(p.outward) * offset));
    boundary = BRepBuilderAPI_MakeFace(plane).Face();
    return BRepPrimAPI_MakeHalfSpace(boundary, plane.Location().Translated(gp_Vec(p.outward) * -1))
        .Solid();
}
std::vector<TopoDS_Shape> descendants(const TopoDS_Shape& face,
                                      const Handle(BRepTools_History) & history,
                                      const TopoDS_Shape& shape) {
    TopTools_IndexedMapOfShape members;
    TopExp::MapShapes(shape, TopAbs_FACE, members);
    std::vector<TopoDS_Shape> result;
    if (members.Contains(face))
        result.push_back(face);
    for (TopTools_ListIteratorOfListOfShape it(history->Modified(face)); it.More(); it.Next())
        if (members.Contains(it.Value()))
            result.push_back(it.Value());
    return result;
}
TopoDS_Shape unique_common_edge(const std::vector<TopoDS_Shape>& first,
                                const std::vector<TopoDS_Shape>& second) {
    TopTools_IndexedMapOfShape found;
    for (const auto& a : first)
        for (const auto& b : second) {
            TopTools_IndexedMapOfShape edges;
            TopExp::MapShapes(a, TopAbs_EDGE, edges);
            for (TopExp_Explorer e(b, TopAbs_EDGE); e.More(); e.Next())
                if (edges.Contains(e.Current()))
                    found.Add(e.Current());
        }
    return found.Extent() == 1 ? found(1) : TopoDS_Shape{};
}
TopoDS_Shape common_edge(const std::vector<TopoDS_Shape>& first,
                         const std::vector<TopoDS_Shape>& second) {
    auto edge = unique_common_edge(first, second);
    if (edge.IsNull())
        throw std::runtime_error("FILLET_BOUNDARY_SUPPORT_INTERSECTION_AMBIGUOUS");
    return edge;
}
void check_corner_tangency(const TopoDS_Shape& shape) {
    Stage timing{"corner_tangency"};
    TopTools_IndexedDataMapOfShapeListOfShape adjacent;
    TopExp::MapShapesAndAncestors(shape, TopAbs_EDGE, TopAbs_FACE, adjacent);
    for (int i = 1; i <= adjacent.Extent(); ++i) {
        const auto& pair = adjacent.FindFromIndex(i);
        if (pair.Extent() != 2)
            continue;
        const auto first = TopoDS::Face(pair.First()), second = TopoDS::Face(pair.Last());
        BRepAdaptor_Surface a(first), b(second);
        if (a.GetType() == GeomAbs_Plane || b.GetType() == GeomAbs_Plane)
            continue;  // Limiting caps need not be tangent.
        if (a.GetType() != GeomAbs_BSplineSurface && b.GetType() != GeomAbs_BSplineSurface)
            continue;
        const auto edge = TopoDS::Edge(adjacent.FindKey(i));
        if (BRep_Tool::Degenerated(edge))
            continue;
        double lo, hi, otherLo, otherHi;
        const auto ca = BRep_Tool::CurveOnSurface(edge, first, lo, hi),
                   cb = BRep_Tool::CurveOnSurface(edge, second, otherLo, otherHi);
        if (ca.IsNull() || cb.IsNull() || std::abs(lo - otherLo) > tolerance ||
            std::abs(hi - otherHi) > tolerance)
            throw std::runtime_error("FILLET_BOUNDARY_PCURVE_PARAMETER_MISMATCH");
        for (int sample = 1; sample <= 7; ++sample) {
            const double parameter = lo + (hi - lo) * sample / 8.;
            const auto normalAt = [&](const BRepAdaptor_Surface& surface,
                                      const Handle(Geom2d_Curve) & curve) {
                const auto uv = curve->Value(parameter);
                gp_Pnt p;
                gp_Vec du, dv;
                surface.D1(uv.X(), uv.Y(), p, du, dv);
                return gp_Dir(du.Crossed(dv));
            };
            const double cosine = std::abs(normalAt(a, ca).Dot(normalAt(b, cb)));
            if (cosine < 1 - 1e-6) {
                std::clog << "fillet_boundary stage=corner_tangency normal_cosine=" << cosine
                          << '\n';
                throw std::runtime_error("FILLET_BOUNDARY_CORNER_TANGENCY_FAILED");
            }
        }
    }
}
// At equal rolling radii the bounded spine may end exactly on an existing
// blend axis. Reconstruct the sharp supports, then solve the connected junction
// as one contour network. Only tangent convex cylinders qualify for removal.
FilletBoundaryResult round_existing_junction(const TopoDS_Shape& input,
                                             const std::vector<TopoDS_Shape>& selected,
                                             double radius, const Message_ProgressRange& progress) {
    Message_ProgressScope steps(progress, "Fillet junction", 7);
    TopTools_IndexedDataMapOfShapeListOfShape edge_faces, vertex_faces;
    TopExp::MapShapesAndAncestors(input, TopAbs_EDGE, TopAbs_FACE, edge_faces);
    TopExp::MapShapesAndAncestors(input, TopAbs_VERTEX, TopAbs_FACE, vertex_faces);
    using Pair = std::pair<TopoDS_Shape, TopoDS_Shape>;
    std::vector<Pair> requested, prior;
    TopTools_IndexedMapOfShape candidates, blends;
    for (const auto& edge : selected) {
        if (edge.ShapeType() != TopAbs_EDGE ||
            BRepAdaptor_Curve(TopoDS::Edge(edge)).GetType() != GeomAbs_Line)
            return {};
        const auto& pair = edge_faces.FindFromKey(edge);
        if (pair.Extent() != 2)
            return {};
        for (const auto& face : pair)
            if (BRepAdaptor_Surface(TopoDS::Face(face)).GetType() != GeomAbs_Plane)
                return {};
        requested.emplace_back(pair.First(), pair.Last());
        for (TopExp_Explorer v(edge, TopAbs_VERTEX); v.More(); v.Next())
            for (const auto& f : vertex_faces.FindFromKey(v.Current()))
                candidates.Add(f);
    }
    for (int i = 1; i <= candidates.Extent(); ++i) {
        const auto f = TopoDS::Face(candidates(i));
        BRepAdaptor_Surface surface(f);
        if (surface.GetType() != GeomAbs_Cylinder || !convex_cylinder(f))
            continue;
        const auto cylinder = surface.Cylinder();
        if (std::abs(cylinder.Radius() - radius) > Precision::Confusion())
            continue;
        TopTools_IndexedMapOfShape supports, neighbours;
        for (TopExp_Explorer e(f, TopAbs_EDGE); e.More(); e.Next()) {
            for (const auto& side : edge_faces.FindFromKey(e.Current())) {
                if (side.IsSame(f))
                    continue;
                const auto adjacent = BRepAdaptor_Surface(TopoDS::Face(side));
                if (adjacent.GetType() == GeomAbs_Cylinder)
                    neighbours.Add(side);
                if (adjacent.GetType() != GeomAbs_Plane)
                    continue;
                const auto plane = adjacent.Plane();
                if (plane.Axis().Direction().IsNormal(cylinder.Axis().Direction(),
                                                      Precision::Angular()) &&
                    std::abs(plane.Distance(cylinder.Location()) - radius) <=
                        Precision::Confusion())
                    supports.Add(side);
            }
        }
        if (supports.Extent() != 2)
            continue;
        blends.Add(f);
        prior.emplace_back(supports(1), supports(2));
        for (int j = 1; j <= neighbours.Extent(); ++j)
            candidates.Add(neighbours(j));
    }
    if (prior.empty())
        return {};
    BRepAlgoAPI_Defeaturing heal;
    heal.SetShape(input);
    heal.SetToFillHistory(true);
    for (int i = 1; i <= blends.Extent(); ++i)
        heal.AddFaceToRemove(blends(i));
    heal.Build(steps.Next());
    if (progress.UserBreak())
        throw std::runtime_error("EVALUATION_CANCELLED");
    if (!heal.IsDone() || heal.HasWarnings() || heal.HasErrors())
        return {};
    for (int i = 1; i <= blends.Extent(); ++i)
        if (!heal.IsDeleted(blends(i)))
            return {};
    const auto sharp = [&](const Pair& pair) {
        return unique_common_edge(descendants(pair.first, heal.History(), heal.Shape()),
                                  descendants(pair.second, heal.History(), heal.Shape()));
    };
    // Build in the common support frame so that the rolling computation uses
    // the same parameters for translated and rotated instances.
    const auto line = BRepAdaptor_Curve(TopoDS::Edge(selected.front())).Line();
    gp_Trsf local;
    local.SetTransformation(
        gp_Ax3(line.Location(), line.Direction(), normal(TopoDS::Face(requested.front().first))));
    BRepBuilderAPI_Transform to_local(heal.Shape(), local, Standard_True);
    BRepFilletAPI_MakeFillet joint(to_local.Shape()), restored(to_local.Shape());
    for (auto* builder : {&joint, &restored})
        builder->SetParams(1e-2, 1e-8, 1e-8, 1e-8, 1e-8, 1e-4);
    for (const auto& p : prior) {
        const auto source = sharp(p);
        if (source.IsNull())
            return {};
        const auto e = TopoDS::Edge(to_local.ModifiedShape(source));
        if (!restored.Contour(e))
            restored.Add(radius, e);
        if (!joint.Contour(e))
            joint.Add(radius, e);
    }
    // Only use the healed supports if replaying the old blends reconstructs
    // the original stock. This excludes unintended edits away from the corner.
    restored.Build(steps.Next());
    if (progress.UserBreak())
        throw std::runtime_error("EVALUATION_CANCELLED");
    if (!restored.IsDone())
        return {};
    const auto original =
        BRepBuilderAPI_Transform(restored.Shape(), local.Inverted(), Standard_True).Shape();
    if (material_difference(input, original, steps.Next()) ||
        material_difference(original, input, steps.Next()))
        return {};
    std::vector<TopoDS_Edge> edges;
    for (const auto& p : requested) {
        const auto source = sharp(p);
        if (source.IsNull())
            return {};
        edges.push_back(TopoDS::Edge(to_local.ModifiedShape(source)));
        if (!joint.Contour(edges.back()))
            joint.Add(radius, edges.back());
    }
    joint.Build(steps.Next());
    if (progress.UserBreak())
        throw std::runtime_error("EVALUATION_CANCELLED");
    if (!joint.IsDone())
        return {};
    BRepBuilderAPI_Transform placed(joint.Shape(), local.Inverted(), Standard_True);
    valid(placed.Shape(), "JOINT");
    if (material_difference(placed.Shape(), input, steps.Next()))
        return {};
    FilletBoundaryResult result;
    result.history = new BRepTools_History();
    for (size_t i = 0; i < edges.size(); ++i)
        for (const auto& patch : joint.Generated(edges[i]))
            result.history->AddGenerated(selected[i], placed.ModifiedShape(patch));
    result.shape = boolean_shape<BRepAlgoAPI_Common>(placed.Shape(), input, result.history,
                                                     "joint_stock", nullptr, steps.Next());
    valid(result.shape, "JOINT_STOCK");
    check_tolerance(input, result);
    result.diagnostics.push_back("FILLET_CONNECTED_JUNCTION");
    return result;
}

// Parallel-capped convex prisms may include cylindrical side supports.
// Extend the actual cap and its boundary, preserving exact curve provenance.
FilletBoundaryResult prism_boundary(const TopoDS_Shape& input,
                                    const std::vector<TopoDS_Shape>& selected, double radius) {
    bool curvedSupport = false;
    for (TopExp_Explorer it(input, TopAbs_FACE); it.More(); it.Next())
        curvedSupport |=
            BRepAdaptor_Surface(TopoDS::Face(it.Current())).GetType() == GeomAbs_Cylinder;
    if (!curvedSupport)
        return {};
    TopTools_IndexedDataMapOfShapeListOfShape adjacent;
    TopExp::MapShapesAndAncestors(input, TopAbs_EDGE, TopAbs_FACE, adjacent);
    if (!adjacent.Contains(selected.front()))
        return {};
    TopoDS_Face cap;
    for (TopTools_ListIteratorOfListOfShape it(adjacent.FindFromKey(selected.front())); it.More();
         it.Next()) {
        const auto f = TopoDS::Face(it.Value());
        if (BRepAdaptor_Surface(f).GetType() != GeomAbs_Plane)
            continue;
        TopTools_IndexedMapOfShape boundary;
        TopExp::MapShapes(f, TopAbs_EDGE, boundary);
        bool all = true;
        for (const auto& e : selected)
            all &= boundary.Contains(e);
        if (!all)
            continue;
        const auto inward = normal(f).Reversed();
        bool family = true;
        int ends = 0;
        for (TopExp_Explorer faces(input, TopAbs_FACE); faces.More(); faces.Next()) {
            const auto face = TopoDS::Face(faces.Current());
            BRepAdaptor_Surface surface(face);
            if (surface.GetType() == GeomAbs_Plane) {
                const double alignment = std::abs(normal(face).Dot(inward));
                if (alignment > 1 - 1e-9)
                    ++ends;
                else if (alignment > 1e-9)
                    family = false;
            } else if (surface.GetType() != GeomAbs_Cylinder || !convex_cylinder(face) ||
                       std::abs(surface.Cylinder().Axis().Direction().Dot(inward)) < 1 - 1e-9)
                family = false;
        }
        if (family && ends == 2) {
            cap = f;
            break;
        }
    }
    if (cap.IsNull())
        return {};
    TopTools_IndexedMapOfShape wires;
    TopExp::MapShapes(cap, TopAbs_WIRE, wires);
    if (wires.Extent() != 1)
        return {};
    const auto plane = BRepAdaptor_Surface(cap).Plane();
    const auto inward = normal(cap).Reversed();
    double height = 0;
    for (TopExp_Explorer it(input, TopAbs_VERTEX); it.More(); it.Next()) {
        const double d = gp_Vec(plane.Location(), BRep_Tool::Pnt(TopoDS::Vertex(it.Current())))
                             .Dot(gp_Vec(inward));
        if (d < -tolerance)
            return {};
        height = std::max(height, d);
    }
    if (radius < height - tolerance)
        return {};
    // Every planar side is a global material support; reject concave profiles.
    for (TopExp_Explorer it(input, TopAbs_FACE); it.More(); it.Next()) {
        auto face = TopoDS::Face(it.Current());
        BRepAdaptor_Surface surface(face);
        if (surface.GetType() != GeomAbs_Plane)
            continue;
        for (TopExp_Explorer v(input, TopAbs_VERTEX); v.More(); v.Next())
            if (gp_Vec(surface.Plane().Location(), BRep_Tool::Pnt(TopoDS::Vertex(v.Current())))
                    .Dot(gp_Vec(normal(face))) > tolerance)
                return {};
    }
    BRepBuilderAPI_Copy copy(cap, true, false);
    BRepPrimAPI_MakePrism work(copy.Shape(), gp_Vec(inward) * (height + 4 * radius));
    BRepFilletAPI_MakeFillet round(work.Shape());
    round.SetParams(1e-2, 1e-8, 1e-8, 1e-8, 1e-8, 1e-4);
    std::vector<TopoDS_Shape> workEdges;
    for (const auto& e : selected) {
        auto edge = work.FirstShape(copy.ModifiedShape(e));
        workEdges.push_back(edge);
        round.Add(radius, TopoDS::Edge(edge));
    }
    {
        Stage timing{"prismatic_tangent_and_corner"};
        round.Build();
    }
    if (!round.IsDone())
        return {};
    FilletBoundaryResult result;
    result.history = new BRepTools_History();
    for (size_t i = 0; i < selected.size(); ++i)
        for (TopTools_ListIteratorOfListOfShape it(round.Generated(workEdges[i])); it.More();
             it.Next())
            result.history->AddGenerated(selected[i], it.Value());
    result.shape = boolean_shape<BRepAlgoAPI_Common>(round.Shape(), input, result.history,
                                                     "prismatic_limit_trim");
    check_corner_tangency(result.shape);
    Stage validation{"prismatic_validation"};
    valid(result.shape, "PRISMATIC_CLOSURE");
    check_tolerance(input, result);
    BRepAlgoAPI_Check check(result.shape, false, true);
    if (!check.IsValid())
        throw std::runtime_error("FILLET_BOUNDARY_SELF_INTERFERENCE");
    TopTools_IndexedMapOfShape live;
    TopExp::MapShapes(result.shape, TopAbs_FACE, live);
    for (const auto& edge : selected) {
        bool retained = false;
        for (TopTools_ListIteratorOfListOfShape it(result.history->Generated(edge)); it.More();
             it.Next())
            retained |= live.Contains(it.Value());
        if (!retained)
            throw std::runtime_error("FILLET_BOUNDARY_TRANSITION_CONSUMED_BY_LIMITS");
    }
    result.diagnostics.push_back("FILLET_SUPPORT_DOMAIN_EXTENDED:ANALYTIC_PRISM");
    return result;
}
}  // namespace
FilletBoundaryResult rebuild_fillet_boundary(const TopoDS_Shape& input,
                                             const std::vector<TopoDS_Shape>& selected,
                                             double radius, const Message_ProgressRange& progress) {
    Stage total{"total"};
    TopTools_IndexedMapOfShape faces, vertices, solids;
    TopExp::MapShapes(input, TopAbs_FACE, faces);
    TopExp::MapShapes(input, TopAbs_VERTEX, vertices);
    TopExp::MapShapes(input, TopAbs_SOLID, solids);
    if (solids.Extent() != 1 || faces.Extent() > 128 || selected.empty() || selected.size() > 64)
        return {};
    Bnd_Box budget;
    BRepBndLib::AddOptimal(input, budget, false, false);
    double bx0, by0, bz0, bx1, by1, bz1;
    budget.Get(bx0, by0, bz0, bx1, by1, bz1);
    if (!std::isfinite(radius) || radius <= 0 ||
        radius > 100 * gp_Pnt(bx0, by0, bz0).Distance(gp_Pnt(bx1, by1, bz1)))
        throw std::invalid_argument("FILLET_BOUNDARY_SUPPORT_EXTENSION_LIMIT");
    auto junction = round_existing_junction(input, selected, radius, progress);
    if (progress.UserBreak())
        throw std::runtime_error("EVALUATION_CANCELLED");
    if (junction.IsDone())
        return junction;
    auto prismatic = prism_boundary(input, selected, radius);
    if (prismatic.IsDone())
        return prismatic;
    std::vector<Plane> planes;
    std::vector<TopoDS_Face> curved;
    std::vector<int> planeIndex(faces.Extent(), -1);
    bool convex = true;
    for (int i = 1; i <= faces.Extent(); ++i) {
        const auto face = TopoDS::Face(faces(i));
        BRepAdaptor_Surface s(face);
        if (s.GetType() != GeomAbs_Plane) {
            curved.push_back(face);
            continue;
        }
        const auto n = normal(face);
        bool bounding = true;
        for (int j = 1; j <= vertices.Extent(); ++j)
            if (gp_Vec(s.Plane().Location(), BRep_Tool::Pnt(TopoDS::Vertex(vertices(j))))
                    .Dot(gp_Vec(n)) > tolerance)
                bounding = false;
        convex &= bounding;
        planeIndex[i - 1] = static_cast<int>(planes.size());
        planes.push_back({face, s.Plane(), n, bounding});
    }
    // The existing concave sector construction only reads planar supports.
    // Remote curved faces remain immutable input; they are not support planes.
    if (!curved.empty()) {
        convex = false;
        for (auto& p : planes) {
            if (!p.bounding)
                continue;
            gp_Trsf local;
            local.SetTransformation(gp_Ax3(p.plane.Location(), p.outward));
            for (const auto& face : curved) {
                Bnd_Box bounds;
                BRepBndLib::AddOptimal(BRepBuilderAPI_Transform(face, local, Standard_True).Shape(),
                                       bounds, Standard_False, Standard_False);
                double x0, y0, z0, x1, y1, z1;
                bounds.Get(x0, y0, z0, x1, y1, z1);
                if (z1 > tolerance) {
                    p.bounding = false;
                    break;
                }
            }
        }
    }
    TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
    TopExp::MapShapesAndAncestors(input, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
    std::vector<Support> supports;
    std::vector<bool> fixed(planes.size(), false);
    double reach = radius;
    bool exceeds = false;
    for (const auto& edge : selected) {
        if (!edgeFaces.Contains(edge) || edgeFaces.FindFromKey(edge).Extent() != 2)
            return {};
        BRepAdaptor_Curve curve(TopoDS::Edge(edge));
        if (curve.GetType() != GeomAbs_Line)
            return {};
        const auto& adjacent = edgeFaces.FindFromKey(edge);
        const int a = planeIndex[faces.FindIndex(adjacent.First()) - 1],
                  b = planeIndex[faces.FindIndex(adjacent.Last()) - 1];
        if (a < 0 || b < 0)
            return {};
        const auto n1 = gp_Vec(planes[a].outward), n2 = gp_Vec(planes[b].outward);
        const double cosine = n1.Dot(n2);
        if (1 + cosine < 1e-6 || 1 - cosine < 1e-6)
            return {};
        const auto p = curve.Value((curve.FirstParameter() + curve.LastParameter()) / 2);
        const double probe =
            std::min(radius, curve.LastParameter() - curve.FirstParameter()) * 1e-4;
        if (probe < 10 * tolerance)
            return {};
        const auto state =
            BRepClass3d_SolidClassifier(input, p.Translated((n1 - n2) * probe), tolerance).State();
        if (state != TopAbs_IN && state != TopAbs_OUT)
            return {};
        const bool isConvex = state == TopAbs_OUT;
        const double sign = isConvex ? -1 : 1;
        const auto center = p.Translated((n1 + n2) * (sign * radius / (1 + cosine)));
        const auto t1 = center.Translated(n1 * (-sign * radius)),
                   t2 = center.Translated(n2 * (-sign * radius));
        reach = std::max({reach, p.Distance(t1), p.Distance(t2)});
        exceeds |= BRepClass_FaceClassifier(planes[a].face, t1, tolerance).State() != TopAbs_IN ||
                   BRepClass_FaceClassifier(planes[b].face, t2, tolerance).State() != TopAbs_IN;
        supports.push_back({edge, a, b, p, center, t1, t2, curve.Line().Direction(), isConvex});
        fixed[a] = fixed[b] = true;
    }
    if (!exceeds) {
        std::clog << "fillet_boundary unsupported=within_finite_supports curved=" << curved.size()
                  << '\n';
        return {};
    }
    Bnd_Box box;
    BRepBndLib::AddOptimal(input, box, Standard_False, Standard_False);
    double x0, y0, z0, x1, y1, z1;
    box.Get(x0, y0, z0, x1, y1, z1);
    const double diagonal = gp_Pnt(x0, y0, z0).Distance(gp_Pnt(x1, y1, z1));
    if (reach > 100 * diagonal)
        throw std::invalid_argument("FILLET_BOUNDARY_SUPPORT_EXTENSION_LIMIT");
    const double margin = 2 * (reach + radius);
    FilletBoundaryResult result;
    GeneratedFaces materialFaces;
    result.history = new BRepTools_History();
    if (convex) {
        Stage stage{"convex_support_extension"};
        auto working = BRepPrimAPI_MakeBox(gp_Pnt(x0 - margin, y0 - margin, z0 - margin),
                                           gp_Pnt(x1 + margin, y1 + margin, z1 + margin))
                           .Shape();
        Handle(BRepTools_History) supportHistory = new BRepTools_History();
        std::vector<TopoDS_Face> boundaries;
        for (std::size_t i = 0; i < planes.size(); ++i) {
            TopoDS_Face boundary;
            const auto space = halfspace(planes[i], fixed[i] ? 0 : margin, boundary);
            boundaries.push_back(boundary);
            working = boolean_shape<BRepAlgoAPI_Common>(working, space, supportHistory,
                                                        "support_extension");
        }
        valid(working, "SUPPORT_EXTENSION");
        BRepFilletAPI_MakeFillet round(working);
        for (const auto& s : supports) {
            const auto edge =
                common_edge(descendants(boundaries[s.first], supportHistory, working),
                            descendants(boundaries[s.second], supportHistory, working));
            result.history->AddModified(s.edge, edge);
            round.Add(radius, TopoDS::Edge(edge));
        }
        {
            Stage timing{"tangent_and_corner"};
            round.Build();
        }
        if (!round.IsDone())
            throw std::runtime_error(round.NbFaultyVertices() > 0
                                         ? "FILLET_BOUNDARY_CORNER_CLOSURE_FAILED"
                                         : "FILLET_BOUNDARY_TANGENT_CONSTRUCTION_FAILED");
        // Fillet's generated faces are reached through the constructed contour;
        // retain that explicit construction relation before composing trim history.
        for (const auto& s : supports) {
            const auto edge =
                common_edge(descendants(boundaries[s.first], supportHistory, working),
                            descendants(boundaries[s.second], supportHistory, working));
            for (TopTools_ListIteratorOfListOfShape it(round.Generated(edge)); it.More(); it.Next())
                result.history->AddGenerated(s.edge, it.Value());
        }
        result.history->Merge(fillet_history(working, round));
        result.shape =
            boolean_shape<BRepAlgoAPI_Common>(round.Shape(), input, result.history, "limit_trim");
        result.diagnostics.push_back("FILLET_SUPPORT_DOMAIN_EXTENDED:CONVEX_PLANAR");
    } else {
        // Concave plane-plane roots. A bounded sector outside the rolling
        // cylinder fills material; all global supporting planes remain limits.
        if (supports.size() != 1)
            return {};
        for (const auto& s : supports)
            if (s.convex)
                return {};
        // Bound the sector by actual planar end faces incident to the selected
        // root vertices. A remote existing blend can extend beyond those local
        // limits, so a whole-Body hull is not a valid endpoint test.
        TopTools_IndexedDataMapOfShapeListOfShape vertexFaces;
        TopExp::MapShapesAndAncestors(input, TopAbs_VERTEX, TopAbs_FACE, vertexFaces);
        std::vector<bool> localLimits(planes.size(), false);
        for (const auto& s : supports) {
            TopoDS_Vertex a, b;
            TopExp::Vertices(TopoDS::Edge(s.edge), a, b);
            for (const auto& vertex : {a, b}) {
                bool bounded = false;
                for (std::size_t i = 0; i < planes.size(); ++i) {
                    const auto& p = planes[i];
                    if (vertexFaces.Contains(vertex) &&
                        vertexFaces.FindFromKey(vertex).Contains(p.face) &&
                        std::abs(p.outward.Dot(s.axis)) > 1e-6 &&
                        p.plane.Distance(BRep_Tool::Pnt(vertex)) <= tolerance &&
                        gp_Vec(p.plane.Location(), s.point).Dot(gp_Vec(p.outward)) < -tolerance) {
                        localLimits[i] = true;
                        bounded = true;
                    }
                }
                if (!bounded) {
                    const auto point = BRep_Tool::Pnt(vertex);
                    std::clog << "fillet_boundary unsupported=unbounded_root_endpoint point="
                              << point.X() << "," << point.Y() << "," << point.Z() << '\n';
                    return {};
                }
            }
        }
        result.shape = input;
        for (const auto& s : supports) {
            double low = 0, high = 0;
            for (int i = 1; i <= vertices.Extent(); ++i) {
                const auto d = gp_Vec(s.point, BRep_Tool::Pnt(TopoDS::Vertex(vertices(i))))
                                   .Dot(gp_Vec(s.axis));
                low = std::min(low, d);
                high = std::max(high, d);
            }
            low -= margin;
            high += margin;
            const auto shift = gp_Vec(s.axis) * low;
            BRepBuilderAPI_MakePolygon poly;
            poly.Add(s.point.Translated(shift));
            poly.Add(s.tangent1.Translated(shift));
            poly.Add(s.center.Translated(shift));
            poly.Add(s.tangent2.Translated(shift));
            poly.Close();
            const auto prism = BRepPrimAPI_MakePrism(BRepBuilderAPI_MakeFace(poly.Wire()).Face(),
                                                     gp_Vec(s.axis) * (high - low))
                                   .Shape();
            BRepPrimAPI_MakeCylinder cylinder(
                gp_Ax2(s.center.Translated(shift), s.axis, gp_Dir(gp_Vec(s.point, s.center))),
                radius, high - low);
            result.history->AddGenerated(s.edge, cylinder.Face());
            auto fill = boolean_shape<BRepAlgoAPI_Cut>(prism, cylinder.Shape(), result.history,
                                                       "tangent_sector");
            for (std::size_t i = 0; i < planes.size(); ++i)
                if (planes[i].bounding || localLimits[i]) {
                    const auto& p = planes[i];
                    TopoDS_Face boundary;
                    auto space = halfspace(p, 0, boundary);
                    // The limiting plane is constructed from this actual face.
                    result.history->AddModified(p.face, boundary);
                    // This cap bounds newly constructed sector material. After
                    // same-domain fusion it can share a face with the old limit;
                    // retain both its original face and actual fillet generator.
                    result.history->AddGenerated(s.edge, boundary);
                    fill = boolean_shape<BRepAlgoAPI_Common>(fill, space, result.history,
                                                             "limit_trim");
                }
            valid(fill, "LIMIT_TRIM");
            // Remote curved boundaries are allowed only when this local sector
            // does not touch them. Never use a planar hull to fill a curved
            // cavity or modify a previous blend as an accidental side effect.
            for (const auto& face : curved) {
                BRepAlgoAPI_Common contact;
                TopTools_ListOfShape args, tools;
                args.Append(fill);
                tools.Append(face);
                contact.SetArguments(args);
                contact.SetTools(tools);
                contact.SetNonDestructive(Standard_True);
                contact.Build();
                if (!contact.IsDone() || contact.HasErrors() ||
                    TopExp_Explorer(contact.Shape(), TopAbs_FACE).More() ||
                    TopExp_Explorer(contact.Shape(), TopAbs_EDGE).More() ||
                    TopExp_Explorer(contact.Shape(), TopAbs_VERTEX).More())
                    return {};
            }
            for (TopExp_Explorer fillFaces(fill, TopAbs_FACE); fillFaces.More(); fillFaces.Next())
                materialFaces.emplace_back(s.edge, fillFaces.Current());
            result.shape = boolean_shape<BRepAlgoAPI_Fuse>(result.shape, fill, result.history,
                                                           "material_assembly", &materialFaces);
        }
        result.diagnostics.push_back("FILLET_SUPPORT_DOMAIN_EXTENDED:CONCAVE_PLANAR");
    }
    {
        Stage stage{"boundary_unify"};
        ShapeUpgrade_UnifySameDomain unify(result.shape, Standard_True, Standard_True,
                                           Standard_False);
        unify.SetSafeInputMode(Standard_True);
        unify.Build();
        transport_generated_faces(materialFaces, *unify.History(), unify.Shape());
        result.history->Merge(unify.History());
        result.shape = unify.Shape();
    }
    {
        Stage stage{"validation"};
        valid(result.shape, "CORNER_CLOSURE");
        check_tolerance(input, result, &materialFaces);
        BRepAlgoAPI_Check check(result.shape, Standard_False, Standard_True);
        if (!check.IsValid())
            throw std::runtime_error("FILLET_BOUNDARY_SELF_INTERFERENCE");
    }
    for (const auto& [source, face] : materialFaces)
        if (!result.history->Generated(source).Contains(face))
            result.history->AddGenerated(source, face);
    // A valid solid with the entire blend consumed is not a successful fillet.
    TopTools_IndexedMapOfShape liveFaces;
    TopExp::MapShapes(result.shape, TopAbs_FACE, liveFaces);
    for (const auto& source : selected) {
        bool retained = false;
        for (TopTools_ListIteratorOfListOfShape it(result.history->Generated(source)); it.More();
             it.Next()) {
            if (it.Value().ShapeType() != TopAbs_FACE || !liveFaces.Contains(it.Value()))
                continue;
            BRepAdaptor_Surface surface(TopoDS::Face(it.Value()));
            if (surface.GetType() == GeomAbs_Cylinder &&
                std::abs(surface.Cylinder().Radius() - radius) <= tolerance)
                retained = true;
        }
        if (!retained)
            throw std::runtime_error("FILLET_BOUNDARY_TRANSITION_CONSUMED_BY_LIMITS");
    }
    if ((convex && !material_difference(input,result.shape)) ||
        (!convex && !material_difference(result.shape,input)))
        throw std::runtime_error("FILLET_BOUNDARY_NO_MATERIAL_CHANGE");
    return result;
}
}  // namespace occccad::kernel::detail
