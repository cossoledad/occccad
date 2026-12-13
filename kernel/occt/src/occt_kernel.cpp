#include <internal/geometry_numbers.hpp>
#include <internal/drawing_projection.hpp>
#include "internal/named_boundary_index.hpp"
#include "internal/body_validation.hpp"
#include "internal/plane_partition.hpp"
#include <BinTools.hxx>
#include <Standard_Version.hxx>
#include "internal/immutable_prefix.hpp"
#include <internal/retained_prefix_budget.hpp>
#include <internal/naming_digest.hpp>
#include "internal/mesh_reuse.hpp"
#include <internal/mass_properties.hpp>
#include <internal/solid_material.hpp>
#include <BSplCLib.hxx>
#include <GeomConvert.hxx>
#include <Geom_TrimmedCurve.hxx>
#include <TColgp_Array2OfPnt.hxx>
#include <TColStd_Array2OfReal.hxx>
#include <BRepBuilderAPI_Sewing.hxx>
#include <BRepBuilderAPI_MakeSolid.hxx>
#include <BRepLib.hxx>
#include <BRepOffsetAPI_MakePipe.hxx>
#include <BRepOffsetAPI_MakePipeShell.hxx>
#include <BRepPrimAPI_MakeCone.hxx>
#include <BRepPrimAPI_MakeCylinder.hxx>
#include <internal/shell_history.hpp>
#include <internal/ruled_shell.hpp>
#include <BRepAdaptor_Curve.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepTools_ShapeSet.hxx>
#include <BRepAlgoAPI_Common.hxx>
#include <BRepAlgoAPI_Check.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BOPAlgo_CellsBuilder.hxx>
#include <BOPAlgo_Splitter.hxx>
#include <BRepAlgoAPI_Section.hxx>
#include <BRepFeat_SplitShape.hxx>
#include <BRepAlgoAPI_Cut.hxx>
#include <BRepAlgoAPI_Fuse.hxx>
#include <BRepBndLib.hxx>
#include <BRepBuilderAPI_Copy.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_MakePolygon.hxx>
#include <BRepBuilderAPI_MakeWire.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepLib_CheckCurveOnSurface.hxx>
#include <BRepCheck_ListIteratorOfListOfStatus.hxx>
#include <BRepCheck_Result.hxx>
#include <BRepCheck_Wire.hxx>
#include <BRepClass3d_SolidClassifier.hxx>
#include <BRepClass_FaceClassifier.hxx>
#include <BRepFilletAPI_MakeChamfer.hxx>
#include <BRepFilletAPI_MakeFillet.hxx>
#include <BRepGProp.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <Message_ProgressIndicator.hxx>
#include "naming_index.hpp"
#include <IMeshData_Status.hxx>
#include <BRepOffsetAPI_DraftAngle.hxx>
#include <BRepAlgoAPI_Defeaturing.hxx>
#include <TColgp_Array1OfPnt2d.hxx>
#include <BRepOffsetAPI_MakeThickSolid.hxx>
#include <BRepOffsetAPI_ThruSections.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRepPrimAPI_MakeCylinder.hxx>
#include <BRepPrimAPI_MakeHalfSpace.hxx>
#include <BRepPrimAPI_MakePrism.hxx>
#include <BRepPrimAPI_MakeRevol.hxx>
#include <BRepTools.hxx>
#include <BRepTools_WireExplorer.hxx>
#include <BRepTools_History.hxx>
#include <BRep_Builder.hxx>
#include <BRep_Tool.hxx>
#include <Bnd_Box.hxx>
#include <GCPnts_AbscissaPoint.hxx>
#include <GProp_GProps.hxx>
#include <GeomTools.hxx>
#include <GeomAPI_Interpolate.hxx>
#include <Geom_BSplineCurve.hxx>
#include <Geom_BSplineSurface.hxx>
#include <Geom_BezierCurve.hxx>
#include <Geom_BezierSurface.hxx>
#include <Geom_Circle.hxx>
#include <Geom_ConicalSurface.hxx>
#include <Geom_CylindricalSurface.hxx>
#include <Geom_Ellipse.hxx>
#include <Geom_Line.hxx>
#include <Geom_Plane.hxx>
#include <GeomAPI_IntCS.hxx>
#include <GeomAPI_ProjectPointOnSurf.hxx>
#include <BRepFill.hxx>
#include <Geom_SphericalSurface.hxx>
#include <Geom_ToroidalSurface.hxx>
#include <IFSelect_ReturnStatus.hxx>
#include <Poly_Triangulation.hxx>
#include <Poly_PolygonOnTriangulation.hxx>
#include <Poly_Polygon3D.hxx>
#include <occccad/kernel/mesh_glb.hpp>
#include <Precision.hxx>
#include <STEPControl_Reader.hxx>
#include <ShapeBuild_ReShape.hxx>
#include <ShapeFix_Face.hxx>
#include <ShapeFix_Shape.hxx>
#include <ShapeFix_ShapeTolerance.hxx>
#include <ShapeUpgrade_UnifySameDomain.hxx>
#include <TColStd_Array1OfInteger.hxx>
#include <TColStd_Array1OfReal.hxx>
#include <TColgp_Array1OfPnt.hxx>
#include <TColgp_HArray1OfPnt.hxx>
#include <TopAbs_Orientation.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopLoc_Location.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopTools_ListIteratorOfListOfShape.hxx>
#include <TopTools_ListOfShape.hxx>
#include <TopTools_MapOfShape.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Compound.hxx>
#include <TopoDS_Edge.hxx>
#include <TopoDS_Face.hxx>
#include <TopoDS_Shape.hxx>
#include <TopoDS_Shell.hxx>
#include <TopoDS_Vertex.hxx>
#include <TopoDS_Wire.hxx>
#include <gp_Ax1.hxx>
#include <gp_Ax2.hxx>
#include <gp_Dir.hxx>
#include <gp_Pnt.hxx>
#include <gp_Quaternion.hxx>
#include <gp_Trsf.hxx>
#include <gp_Vec.hxx>

#include <internal/occt_kernel.hpp>
#include <internal/geometry_feature_support.hpp>
#include <internal/fillet_boundary.hpp>
#include <internal/mesh_boundary.hpp>
#include <internal/edge_profile.hpp>
#include <internal/surface_normals.hpp>
#include <internal/shell_corner.hpp>
#include <internal/shell_junction.hpp>
#include <occccad/kernel/geometry_id.hpp>
#include <occccad/kernel/topology_naming.hpp>

#include <algorithm>
#include <limits>
#include <atomic>
#include <chrono>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <iostream>
#include <optional>
#include <sstream>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <set>
#include <map>
#include <utility>
#include <vector>

namespace occccad::kernel {
namespace {

BoundingBox to_bbox(const Bnd_Box& occt_box) {
    BoundingBox result{};
    if (!occt_box.IsVoid()) {
        occt_box.Get(result.min.x, result.min.y, result.min.z, result.max.x, result.max.y,
                     result.max.z);
    }
    return result;
}

Vec3 to_vec3(const gp_Pnt& point) {
    return {point.X(), point.Y(), point.Z()};
}

int classify_surface(const TopoDS_Face& face) {
    switch (BRepAdaptor_Surface(face, Standard_True).GetType()) {
        case GeomAbs_Plane:
            return 0;
        case GeomAbs_Cylinder:
            return 1;
        case GeomAbs_Cone:
            return 2;
        case GeomAbs_Sphere:
            return 3;
        case GeomAbs_Torus:
            return 4;
        case GeomAbs_BSplineSurface:
            return 5;
        case GeomAbs_BezierSurface:
            return 6;
        case GeomAbs_SurfaceOfExtrusion:
            return 7;
        case GeomAbs_SurfaceOfRevolution:
            return 8;
        case GeomAbs_OffsetSurface:
            return 9;
        default:
            return -1;
    }
}

// A positive-weight spline lies in its pole convex hull. Collinear, ordered
// poles certify a straight, non-backtracking segment over the entire trimmed
// interval; display tessellation or a few sampled points cannot certify this.
std::optional<gp_Lin> analytic_line(const TopoDS_Edge& edge) {
    BRepAdaptor_Curve curve(edge);
    if (curve.GetType() == GeomAbs_Line)
        return curve.Line();
    if (curve.GetType() != GeomAbs_BSplineCurve ||
        !std::isfinite(curve.FirstParameter()) || !std::isfinite(curve.LastParameter()))
        return std::nullopt;
    auto spline = Handle(Geom_BSplineCurve)::DownCast(curve.BSpline()->Copy());
    if (spline->IsPeriodic())
        return std::nullopt;
    spline->Segment(curve.FirstParameter(), curve.LastParameter());
    const auto start = spline->StartPoint(), end = spline->EndPoint();
    const double length = start.Distance(end);
    const double tolerance = Precision::Confusion();
    if (length <= tolerance)
        return std::nullopt;
    const gp_Lin line(start, gp_Dir(gp_Vec(start, end)));
    double previous = -tolerance;
    for (int i = 1; i <= spline->NbPoles(); ++i) {
        const auto pole = spline->Pole(i);
        const double parameter = gp_Vec(start, pole).Dot(gp_Vec(line.Direction()));
        if (spline->Weight(i) <= 0 || line.Distance(pole) > tolerance ||
            parameter < previous - tolerance || parameter < -tolerance ||
            parameter > length + tolerance)
            return std::nullopt;
        previous = parameter;
    }
    return line;
}

int classify_curve(const TopoDS_Edge& edge) {
    if (analytic_line(edge))
        return 0;
    switch (BRepAdaptor_Curve(edge).GetType()) {
        case GeomAbs_Line:
            return 0;
        case GeomAbs_Circle:
            return 1;
        case GeomAbs_Ellipse:
            return 2;
        case GeomAbs_BSplineCurve:
            return 3;
        case GeomAbs_Hyperbola:
            return 4;
        case GeomAbs_Parabola:
            return 5;
        case GeomAbs_BezierCurve:
            return 6;
        case GeomAbs_OffsetCurve:
            return 7;
        default:
            return -1;
    }
}

TopologyProperty number_property(std::string name, const double value) {
    TopologyProperty result;
    result.name = std::move(name);
    result.kind = TopologyProperty::Kind::NUMBER;
    result.number_value = value;
    return result;
}

TopologyProperty integer_property(std::string name, const int64_t value) {
    TopologyProperty result;
    result.name = std::move(name);
    result.kind = TopologyProperty::Kind::INTEGER;
    result.integer_value = value;
    return result;
}

TopologyProperty text_property(std::string name, std::string value) {
    TopologyProperty result;
    result.name = std::move(name);
    result.kind = TopologyProperty::Kind::TEXT;
    result.text_value = std::move(value);
    return result;
}

TopologyProperty boolean_property(std::string name, const bool value) {
    TopologyProperty result;
    result.name = std::move(name);
    result.kind = TopologyProperty::Kind::BOOLEAN;
    result.bool_value = value;
    return result;
}

TopologyProperty vector_property(std::string name, const gp_XYZ& value) {
    TopologyProperty result;
    result.name = std::move(name);
    result.kind = TopologyProperty::Kind::VECTOR;
    result.vector_value = {value.X(), value.Y(), value.Z()};
    return result;
}

// A surface parameter normal ignores the owning face's orientation. Solid
// boundary normals must include it (including walls facing into a cavity).
gp_Dir oriented_plane_normal(const TopoDS_Face& face, const gp_Pln& plane) {
    auto normal = plane.Axis().Direction();
    if (face.Orientation() == TopAbs_REVERSED)
        normal.Reverse();
    return normal;
}

// A cylindrical adaptor can retain an indirect Ax3 after a profile is swept
// opposite its circle normal. Face orientation alone then reverses the meaning
// of shaft versus cavity. Material side is relative to the canonical outward
// radial cylinder normal, independent of that parameterization.
int analytic_material_side(const TopoDS_Face& face, const BRepAdaptor_Surface& surface) {
    int side = face.Orientation() == TopAbs_REVERSED ? -1 : 1;
    if (surface.GetType() == GeomAbs_Cylinder && !surface.Cylinder().Direct())
        side = -side;
    return side;
}

// Recognition is a read-only aid for the current artifact. Never turn a
// geometric similarity into a persistent reference or cross solid boundaries.
void recognize_face(const TopoDS_Face& face, const TopTools_IndexedMapOfShape& faces,
                    const TopTools_IndexedMapOfShape& solids, FaceInfo& result) {
    if (solids.IsEmpty() || faces.Extent() > 4096)
        return;
    TopTools_IndexedMapOfShape owner;
    for (int i = 1; i <= solids.Extent(); ++i) {
        owner.Clear();
        TopExp::MapShapes(solids(i), TopAbs_FACE, owner);
        if (owner.Contains(face))
            break;
    }
    if (!owner.Contains(face))
        return;
    BRepAdaptor_Surface surface(face);
    const bool cylinder = surface.GetType() == GeomAbs_Cylinder;
    const auto land = [](const TopoDS_Face& f) {
        std::vector<TopoDS_Edge> rims;
        TopoDS_Edge seam;
        return detail::geometry_features::complete_cylindrical_land(f, rims, seam);
    };
    const bool full = cylinder && land(face);
    if (full)
        result.recognized_kind = analytic_material_side(face, surface) < 0 ? "BORE" : "SHAFT";
    TopTools_IndexedMapOfShape edges;
    TopExp::MapShapes(face, TopAbs_EDGE, edges);
    for (int j = 1; j <= owner.Extent(); ++j) {
        const auto other = TopoDS::Face(owner(j));
        if (other.IsSame(face))
            continue;
        BRepAdaptor_Surface adjacent(other);
        const auto id = faces.FindIndex(other);
        if (full && adjacent.GetType() == GeomAbs_Cylinder &&
            analytic_material_side(face, surface) == analytic_material_side(other, adjacent) &&
            surface.Cylinder().Axis().IsCoaxial(adjacent.Cylinder().Axis(), Precision::Angular(),
                                                Precision::Confusion()) &&
            land(other))
            result.coaxial_faces.push_back(id);
        for (TopExp_Explorer it(other, TopAbs_EDGE); it.More(); it.Next()) {
            const auto e = TopoDS::Edge(it.Current());
            if (!edges.Contains(e) || BRep_Tool::Degenerated(e))
                continue;
            bool tangent = BRep_Tool::Continuity(e, face, other) >= GeomAbs_G1;
            // STEP may omit continuity metadata at a plane/cylinder join.
            if ((cylinder && adjacent.GetType() == GeomAbs_Plane) ||
                (surface.GetType() == GeomAbs_Plane && adjacent.GetType() == GeomAbs_Cylinder)) {
                const auto plane = cylinder ? adjacent.Plane() : surface.Plane();
                const auto wall = cylinder ? surface.Cylinder() : adjacent.Cylinder();
                tangent = plane.Axis().IsNormal(wall.Axis(), Precision::Angular()) &&
                          std::abs(plane.Distance(wall.Location()) - wall.Radius()) <=
                              Precision::Confusion();
            }
            if (tangent) {
                result.tangent_faces.push_back(id);
                break;
            }
        }
    }
    if (cylinder && !full && result.tangent_faces.size() >= 2)
        result.recognized_kind = "FILLET_CANDIDATE";
}

void append_recognition(const TopoDS_Face& face, const TopTools_IndexedMapOfShape& faces,
                        const TopTools_IndexedMapOfShape& solids, FaceInfo& result) {
    try {
        recognize_face(face, faces, solids, result);
    } catch (const Standard_Failure&) {
        // A missing adaptor on imported geometry must not hide its properties.
        result.recognized_kind.clear();
        result.coaxial_faces.clear();
        result.tangent_faces.clear();
    }
}
void append_surface_properties(const TopoDS_Face& face, FaceInfo& output) {
    BRepAdaptor_Surface surface(face, Standard_True);
    output.properties.push_back(text_property("lengthUnit", "mm"));
    output.properties.push_back(text_property("angleUnit", "rad"));
    // +1: outward analytic normal; -1: the material lies on the other side
    // (e.g. a cavity wall). This is not a Same/Opposite constraint intent.
    output.properties.push_back(integer_property("materialSide", analytic_material_side(face, surface)));
    output.properties.push_back(number_property("uFirst", surface.FirstUParameter()));
    output.properties.push_back(number_property("uLast", surface.LastUParameter()));
    output.properties.push_back(number_property("vFirst", surface.FirstVParameter()));
    output.properties.push_back(number_property("vLast", surface.LastVParameter()));
    output.properties.push_back(number_property("tolerance", BRep_Tool::Tolerance(face)));
    output.properties.push_back(
        integer_property("orientation", static_cast<int>(face.Orientation())));
    output.properties.push_back(boolean_property("uPeriodic", surface.IsUPeriodic()));
    output.properties.push_back(boolean_property("vPeriodic", surface.IsVPeriodic()));
    GProp_GProps area;
    BRepGProp::SurfaceProperties(face, area, 1e-10);
    output.properties.push_back(number_property("area", area.Mass()));
    output.properties.push_back(vector_property("snapCenter", area.CentreOfMass().XYZ()));
    // Read-only interaction hints from actual topological boundaries, never
    // triangulation/PCA. Bounded output: one direction and two axial centers.
    double longest = 0;
    gp_XYZ boundary_direction;
    std::vector<gp_Pnt> circular_centers;
    for (TopExp_Explorer edges(face, TopAbs_EDGE); edges.More(); edges.Next()) {
        BRepAdaptor_Curve edge(TopoDS::Edge(edges.Current()));
        if (edge.GetType() == GeomAbs_Line && std::isfinite(edge.FirstParameter()) && std::isfinite(edge.LastParameter())) {
            const double length = std::abs(edge.LastParameter() - edge.FirstParameter());
            auto direction = edge.Line().Direction().XYZ();
            for (int i = 1; i <= 3; ++i) if (std::abs(direction.Coord(i)) > 1e-12) {
                if (direction.Coord(i) < 0) direction *= -1;
                break;
            }
            const bool tie = std::abs(length - longest) <= 1e-9;
            if (length > longest + 1e-9 || (tie && std::array{direction.X(),direction.Y(),direction.Z()} > std::array{boundary_direction.X(),boundary_direction.Y(),boundary_direction.Z()})) {
                longest = length; boundary_direction = direction;
            }
        } else if (surface.GetType() == GeomAbs_Cylinder && edge.GetType() == GeomAbs_Circle) {
            const auto circle = edge.Circle();
            if (circle.Axis().Direction().IsParallel(surface.Cylinder().Axis().Direction(), 1e-9))
                circular_centers.push_back(circle.Location());
        }
    }
    if (surface.GetType() == GeomAbs_Plane && longest > 1e-9)
        output.properties.push_back(vector_property("snapBoundaryDirection", boundary_direction));
    if (!circular_centers.empty()) {
        const auto axis = surface.Cylinder().Axis();
        std::sort(circular_centers.begin(), circular_centers.end(), [&](const auto& a,const auto& b){
            return gp_Vec(axis.Location(),a).Dot(gp_Vec(axis.Direction())) < gp_Vec(axis.Location(),b).Dot(gp_Vec(axis.Direction()));
        });
        output.properties.push_back(vector_property("snapEndFirst", circular_centers.front().XYZ()));
        output.properties.push_back(vector_property("snapEndLast", circular_centers.back().XYZ()));
    }
    switch (surface.GetType()) {
        case GeomAbs_Plane: {
            const auto value = surface.Plane();
            output.properties.push_back(vector_property("origin", value.Location().XYZ()));
            const auto normal = oriented_plane_normal(face, value);
            output.properties.push_back(vector_property("normal", normal.XYZ()));
            output.properties.push_back(
                vector_property("xDirection", value.XAxis().Direction().XYZ()));
            output.properties.push_back(
                vector_property("yDirection", normal.Crossed(value.XAxis().Direction()).XYZ()));
            break;
        }
        case GeomAbs_Cylinder: {
            const auto value = surface.Cylinder();
            output.properties.push_back(vector_property("origin", value.Location().XYZ()));
            output.properties.push_back(vector_property("axis", value.Axis().Direction().XYZ()));
            output.properties.push_back(number_property("radius", value.Radius()));
            break;
        }
        case GeomAbs_Cone: {
            const auto value = surface.Cone();
            output.properties.push_back(vector_property("apex", value.Apex().XYZ()));
            output.properties.push_back(vector_property("origin", value.Location().XYZ()));
            output.properties.push_back(vector_property("axis", value.Axis().Direction().XYZ()));
            output.properties.push_back(number_property("referenceRadius", value.RefRadius()));
            output.properties.push_back(number_property("semiAngle", value.SemiAngle()));
            output.properties.push_back(integer_property("coneLeaf", value.SemiAngle() >= 0 ? 1 : -1));
            break;
        }
        case GeomAbs_Sphere: {
            const auto value = surface.Sphere();
            output.properties.push_back(vector_property("center", value.Location().XYZ()));
            output.properties.push_back(number_property("radius", value.Radius()));
            break;
        }
        case GeomAbs_Torus: {
            const auto value = surface.Torus();
            output.properties.push_back(vector_property("center", value.Location().XYZ()));
            output.properties.push_back(vector_property("axis", value.Axis().Direction().XYZ()));
            output.properties.push_back(number_property("majorRadius", value.MajorRadius()));
            output.properties.push_back(number_property("minorRadius", value.MinorRadius()));
            break;
        }
        case GeomAbs_BSplineSurface: {
            const auto value = surface.BSpline();
            output.properties.push_back(integer_property("uDegree", value->UDegree()));
            output.properties.push_back(integer_property("vDegree", value->VDegree()));
            output.properties.push_back(integer_property("uPoles", value->NbUPoles()));
            output.properties.push_back(integer_property("vPoles", value->NbVPoles()));
            output.properties.push_back(integer_property("uKnots", value->NbUKnots()));
            output.properties.push_back(integer_property("vKnots", value->NbVKnots()));
            output.properties.push_back(boolean_property("uRational", value->IsURational()));
            output.properties.push_back(boolean_property("vRational", value->IsVRational()));
            break;
        }
        case GeomAbs_BezierSurface: {
            const auto value = surface.Bezier();
            output.properties.push_back(integer_property("uDegree", value->UDegree()));
            output.properties.push_back(integer_property("vDegree", value->VDegree()));
            output.properties.push_back(integer_property("uPoles", value->NbUPoles()));
            output.properties.push_back(integer_property("vPoles", value->NbVPoles()));
            output.properties.push_back(boolean_property("uRational", value->IsURational()));
            output.properties.push_back(boolean_property("vRational", value->IsVRational()));
            break;
        }
        case GeomAbs_SurfaceOfExtrusion:
            output.properties.push_back(vector_property("direction", surface.Direction().XYZ()));
            break;
        case GeomAbs_SurfaceOfRevolution:
            output.properties.push_back(
                vector_property("axisOrigin", surface.AxeOfRevolution().Location().XYZ()));
            output.properties.push_back(
                vector_property("axisDirection", surface.AxeOfRevolution().Direction().XYZ()));
            break;
        default:
            break;
    }
}

void append_curve_properties(const TopoDS_Edge& edge, EdgeInfo& output) {
    BRepAdaptor_Curve curve(edge);
    output.properties.push_back(text_property("lengthUnit", "mm"));
    output.properties.push_back(text_property("parameterUnit", curve.GetType() == GeomAbs_Line ? "mm" : curve.GetType() == GeomAbs_Circle ? "rad" : "native"));
    const double first = curve.FirstParameter();
    const double last = curve.LastParameter();
    output.properties.push_back(number_property("firstParameter", first));
    output.properties.push_back(number_property("lastParameter", last));
    output.properties.push_back(number_property("tolerance", BRep_Tool::Tolerance(edge)));
    if (std::isfinite(first) && std::isfinite(last)) {
        output.properties.push_back(
            number_property("length", GCPnts_AbscissaPoint::Length(curve, first, last)));
    }
    // Exact linear centroid is a requested read-only property, never Naming or
    // Feature metadata. Keep the existing adaptive length policy above.
    GProp_GProps centroid;BRepGProp::LinearProperties(edge,centroid);
    output.properties.push_back(vector_property("centroid",centroid.CentreOfMass().XYZ()));
    output.properties.push_back(boolean_property("closed", curve.IsClosed()));
    output.properties.push_back(boolean_property("periodic", curve.IsPeriodic()));
    if (const auto line = analytic_line(edge); line && curve.GetType() != GeomAbs_Line) {
        output.properties.push_back(text_property("underlyingCurveType", "BSPLINE_CURVE"));
        output.properties.push_back(vector_property("origin", line->Location().XYZ()));
        output.properties.push_back(vector_property("direction", line->Direction().XYZ()));
    }
    switch (curve.GetType()) {
        case GeomAbs_Line: {
            const auto value = curve.Line();
            output.properties.push_back(vector_property("origin", value.Location().XYZ()));
            output.properties.push_back(vector_property("direction", value.Direction().XYZ()));
            break;
        }
        case GeomAbs_Circle: {
            const auto value = curve.Circle();
            output.properties.push_back(vector_property("center", value.Location().XYZ()));
            output.properties.push_back(vector_property("normal", value.Axis().Direction().XYZ()));
            output.properties.push_back(vector_property("xDirection", value.XAxis().Direction().XYZ()));
            output.properties.push_back(number_property("radius", value.Radius()));
            output.properties.push_back(boolean_property("fullCircle", std::abs(last-first-2.0*std::acos(-1.0)) <= Precision::PConfusion()));
            break;
        }
        case GeomAbs_Ellipse: {
            const auto value = curve.Ellipse();
            output.properties.push_back(vector_property("center", value.Location().XYZ()));
            output.properties.push_back(vector_property("normal", value.Axis().Direction().XYZ()));
            output.properties.push_back(number_property("majorRadius", value.MajorRadius()));
            output.properties.push_back(number_property("minorRadius", value.MinorRadius()));
            break;
        }
        case GeomAbs_BSplineCurve: {
            const auto value = curve.BSpline();
            output.properties.push_back(integer_property("degree", value->Degree()));
            output.properties.push_back(integer_property("poles", value->NbPoles()));
            output.properties.push_back(integer_property("knots", value->NbKnots()));
            output.properties.push_back(boolean_property("rational", value->IsRational()));
            break;
        }
        case GeomAbs_Hyperbola: {
            const auto value = curve.Hyperbola();
            output.properties.push_back(vector_property("center", value.Location().XYZ()));
            output.properties.push_back(vector_property("normal", value.Axis().Direction().XYZ()));
            output.properties.push_back(number_property("majorRadius", value.MajorRadius()));
            output.properties.push_back(number_property("minorRadius", value.MinorRadius()));
            break;
        }
        case GeomAbs_Parabola: {
            const auto value = curve.Parabola();
            output.properties.push_back(vector_property("location", value.Location().XYZ()));
            output.properties.push_back(vector_property("axis", value.Axis().Direction().XYZ()));
            output.properties.push_back(number_property("focal", value.Focal()));
            break;
        }
        case GeomAbs_BezierCurve: {
            const auto value = curve.Bezier();
            output.properties.push_back(integer_property("degree", value->Degree()));
            output.properties.push_back(integer_property("poles", value->NbPoles()));
            output.properties.push_back(boolean_property("rational", value->IsRational()));
            break;
        }
        default:
            break;
    }
}

// The default ASCII writer reduces vertex coordinates and trimmed edge ranges
// to 15 significant digits. Downstream operators must see the same double
// values on a native stage and a restored immutable checkpoint.
class CheckpointShapeSet final : public BRepTools_ShapeSet {
public:
    void WriteGeometry(const TopoDS_Shape& shape, Standard_OStream& stream) const override {
        const auto previous = stream.precision(std::numeric_limits<double>::max_digits10);
        BRepTools_ShapeSet::WriteGeometry(shape, stream);
        stream.precision(previous);
    }
};

std::vector<uint8_t> write_brep(const TopoDS_Shape& shape) {
    std::ostringstream stream(std::ios::binary);
    CheckpointShapeSet shapes;
    shapes.SetFormatNb(TopTools_FormatVersion_CURRENT);
    shapes.Add(shape);
    shapes.Write(stream);
    shapes.Write(shape, stream);
    if (!stream.good()) {
        throw std::runtime_error("B-Rep serialization failed");
    }
    const auto bytes = detail::canonical_geometry_numbers(stream.str());
    return {bytes.begin(), bytes.end()};
}

void validate_positive(const double value, const char* name) {
    if (!std::isfinite(value) || value <= 0.0) {
        throw std::invalid_argument(std::string(name) + " must be finite and greater than zero");
    }
}

TopoDS_Shape make_rectangular_pad(const RectangularPadSpec& spec) {
    validate_positive(spec.width, "width");
    validate_positive(spec.height, "height");
    validate_positive(spec.pad_length, "pad_length");
    if (!std::isfinite(spec.origin_x) || !std::isfinite(spec.origin_y)) {
        throw std::invalid_argument("origin must be finite");
    }

    gp_Pnt origin;
    gp_Vec width_axis;
    gp_Vec height_axis;
    gp_Vec pad_axis;
    if (spec.plane == "XY") {
        origin = gp_Pnt(spec.origin_x, spec.origin_y, 0.0);
        width_axis = gp_Vec(spec.width, 0.0, 0.0);
        height_axis = gp_Vec(0.0, spec.height, 0.0);
        pad_axis = gp_Vec(0.0, 0.0, spec.pad_length);
    } else if (spec.plane == "XZ") {
        origin = gp_Pnt(spec.origin_x, 0.0, spec.origin_y);
        width_axis = gp_Vec(spec.width, 0.0, 0.0);
        height_axis = gp_Vec(0.0, 0.0, spec.height);
        pad_axis = gp_Vec(0.0, -spec.pad_length, 0.0);
    } else if (spec.plane == "YZ") {
        origin = gp_Pnt(0.0, spec.origin_x, spec.origin_y);
        width_axis = gp_Vec(0.0, spec.width, 0.0);
        height_axis = gp_Vec(0.0, 0.0, spec.height);
        pad_axis = gp_Vec(spec.pad_length, 0.0, 0.0);
    } else {
        throw std::invalid_argument("plane must be XY, XZ, or YZ");
    }

    const gp_Pnt width_end = origin.Translated(width_axis);
    const gp_Pnt opposite = width_end.Translated(height_axis);
    const gp_Pnt height_end = origin.Translated(height_axis);
    BRepBuilderAPI_MakePolygon polygon;
    polygon.Add(origin);
    polygon.Add(width_end);
    polygon.Add(opposite);
    polygon.Add(height_end);
    polygon.Close();
    if (!polygon.IsDone()) {
        throw std::runtime_error("rectangle wire construction failed");
    }
    BRepBuilderAPI_MakeFace face_builder(polygon.Wire());
    if (!face_builder.IsDone()) {
        throw std::runtime_error("rectangle face construction failed");
    }
    BRepPrimAPI_MakePrism prism(face_builder.Face(), pad_axis);
    prism.Build();
    if (!prism.IsDone()) {
        throw std::runtime_error("pad construction failed");
    }
    return prism.Shape();
}

struct ProfileFrame {
    gp_Pnt origin;
    gp_Dir normal;
    gp_Dir u_direction;
    gp_Dir v_direction;
};

ProfileFrame profile_frame(const ProfilePadSpec& spec) {
    const gp_Vec explicit_normal(spec.plane_normal.x, spec.plane_normal.y, spec.plane_normal.z);
    if (explicit_normal.Magnitude() > 1.0e-9) {
        const gp_Vec explicit_u(spec.plane_u_direction.x, spec.plane_u_direction.y,
                                spec.plane_u_direction.z);
        if (explicit_u.Magnitude() <= 1.0e-9)
            throw std::invalid_argument("explicit sketch plane requires a U direction");
        const gp_Dir normal(explicit_normal);
        const gp_Dir u(explicit_u);
        if (std::abs(normal.Dot(u)) > 1.0e-8)
            throw std::invalid_argument("sketch plane U direction must be perpendicular to normal");
        return {{spec.plane_origin.x, spec.plane_origin.y, spec.plane_origin.z},
                normal,
                u,
                gp_Dir(normal.Crossed(u))};
    }
    if (spec.plane == "XY")
        return {{0, 0, 0}, {0, 0, 1}, {1, 0, 0}, {0, 1, 0}};
    if (spec.plane == "XZ")
        return {{0, 0, 0}, {0, -1, 0}, {1, 0, 0}, {0, 0, 1}};
    if (spec.plane == "YZ")
        return {{0, 0, 0}, {1, 0, 0}, {0, 1, 0}, {0, 0, 1}};
    throw std::invalid_argument("sketch support requires an explicit frame or XY/XZ/YZ datum");
}

gp_Pnt profile_point(const ProfileFrame& frame, const Vec2& point) {
    return frame.origin.Translated(gp_Vec(frame.u_direction).Multiplied(point.x) +
                                   gp_Vec(frame.v_direction).Multiplied(point.y));
}

gp_Ax2 profile_axes(const ProfileFrame& frame, const Vec2& center) {
    return {profile_point(frame, center), frame.normal, frame.u_direction};
}

TopoDS_Edge make_profile_edge(const ProfileCurveSpec& curve, const ProfileFrame& frame) {
    TopoDS_Edge edge;
    if (curve.kind == "LINE") {
        if (std::hypot(curve.end.x - curve.start.x, curve.end.y - curve.start.y) <=
            topology_linear_tolerance_meters * 1000.0)
            throw std::invalid_argument("DEGENERATE_PROFILE_EDGE: line is below naming tolerance");
        edge = BRepBuilderAPI_MakeEdge(profile_point(frame, curve.start),
                                       profile_point(frame, curve.end));
    } else if (curve.kind == "CIRCLE") {
        validate_positive(curve.radius, "profile circle radius");
        Handle(Geom_Circle) circle =
            new Geom_Circle(profile_axes(frame, curve.center), curve.radius);
        edge = BRepBuilderAPI_MakeEdge(circle);
    } else if (curve.kind == "ARC") {
        validate_positive(curve.radius, "profile arc radius");
        const double sweep=curve.end_angle-curve.start_angle;
        if (!std::isfinite(sweep) || std::abs(sweep)>=2*3.14159265358979323846 || curve.radius*std::abs(sweep)<=topology_linear_tolerance_meters*1000.0)
            throw std::invalid_argument("DEGENERATE_PROFILE_EDGE: invalid arc interval or below naming tolerance");
        Handle(Geom_Circle) circle = new Geom_Circle(profile_axes(frame,curve.center),curve.radius);
        edge=BRepBuilderAPI_MakeEdge(circle,std::min(curve.start_angle,curve.end_angle),std::max(curve.start_angle,curve.end_angle));
        if (sweep<0) edge=TopoDS::Edge(edge.Reversed());
    } else if (curve.kind == "ELLIPSE" || curve.kind == "ELLIPTICAL_ARC") {
        validate_positive(curve.minor_radius, "profile ellipse minor radius");
        if (!std::isfinite(curve.major_radius) || curve.major_radius <= curve.minor_radius || !std::isfinite(curve.rotation))
            throw std::invalid_argument("profile ellipse requires major > minor > 0 and finite rotation");
        gp_Ax2 axes = profile_axes(frame, curve.center);
        axes.Rotate(gp_Ax1(axes.Location(),axes.Direction()),curve.rotation);
        Handle(Geom_Ellipse) ellipse = new Geom_Ellipse(axes,curve.major_radius,curve.minor_radius);
        if (curve.kind == "ELLIPSE") edge = BRepBuilderAPI_MakeEdge(ellipse);
        else {
            if (!std::isfinite(curve.start_angle) || !std::isfinite(curve.end_angle) || curve.start_angle==curve.end_angle || std::abs(curve.end_angle-curve.start_angle)>=2*3.14159265358979323846)
                throw std::invalid_argument("invalid elliptical arc parameter interval");
            edge = BRepBuilderAPI_MakeEdge(ellipse,std::min(curve.start_angle,curve.end_angle),std::max(curve.start_angle,curve.end_angle));
            if (curve.end_angle<curve.start_angle) edge=TopoDS::Edge(edge.Reversed());
        }
    } else if (curve.kind == "SPLINE") {
        // Use exact canonical poles and knots when supplied. Legacy FIT input
        // is normalized once here; already canonical curves are never re-fitted.
        auto request=curve;
        if (!request.poles.empty()) request.mode="CONTROL";
        const auto canonical = canonicalize_sketch_curve(request);
        TColgp_Array1OfPnt poles(1,static_cast<int>(canonical.poles.size()));
        TColStd_Array1OfReal weights(1,poles.Length()),knots(1,static_cast<int>(canonical.knots.size()));
        TColStd_Array1OfInteger multiplicities(1,knots.Length());
        if(canonical.weights.size()!=canonical.poles.size() || canonical.multiplicities.size()!=canonical.knots.size())
            throw std::invalid_argument("invalid canonical profile spline arrays");
        for(int i=1;i<=poles.Length();++i) {
            poles.SetValue(i,profile_point(frame,canonical.poles[static_cast<std::size_t>(i-1)]));
            weights.SetValue(i,canonical.weights[static_cast<std::size_t>(i-1)]);
        }
        for(int i=1;i<=knots.Length();++i) {
            knots.SetValue(i,canonical.knots[static_cast<std::size_t>(i-1)]);
            multiplicities.SetValue(i,static_cast<int>(canonical.multiplicities[static_cast<std::size_t>(i-1)]));
        }
        Handle(Geom_BSplineCurve) spline = new Geom_BSplineCurve(poles,weights,knots,multiplicities,
                                                               static_cast<int>(canonical.degree),canonical.periodic);
        edge = BRepBuilderAPI_MakeEdge(spline);
    } else {
        throw std::invalid_argument("unsupported profile curve kind: " + curve.kind);
    }
    if (edge.IsNull())
        throw std::runtime_error("profile edge construction failed");
    return curve.reversed ? TopoDS::Edge(edge.Reversed()) : edge;
}

Vec2 profile_curve_endpoint(const ProfileCurveSpec& curve, const bool start) {
    if (curve.kind == "LINE")
        return start ? curve.start : curve.end;
    if (curve.kind == "ARC") {
        const double angle = start ? curve.start_angle : curve.end_angle;
        return {curve.center.x + curve.radius * std::cos(angle),
                curve.center.y + curve.radius * std::sin(angle)};
    }
    if (curve.kind == "ELLIPSE" || curve.kind == "ELLIPTICAL_ARC") {
        const double t = curve.kind=="ELLIPSE"?0:(start?curve.start_angle:curve.end_angle);
        const double x=curve.major_radius*std::cos(t),y=curve.minor_radius*std::sin(t);
        return {curve.center.x+x*std::cos(curve.rotation)-y*std::sin(curve.rotation),curve.center.y+x*std::sin(curve.rotation)+y*std::cos(curve.rotation)};
    }
    if (curve.kind == "SPLINE") {
        const auto canonical=curve.poles.empty()?canonicalize_sketch_curve(curve):curve;
        return evaluate_sketch_curve(canonical,start?canonical.parameter_start:canonical.parameter_end).point;
    }
    if (curve.kind == "CIRCLE")
        return {curve.center.x + curve.radius, curve.center.y};
    return start ? curve.start : curve.end;
}

struct NamedShape {
    SemanticTopologyRef ref;
    TopoDS_Shape shape;
};

// A directional through Hole is a constructive tool definition, not the finite
// BREP used at its original stage. Copies retain their real semantic slot chain.
struct HoleToolCopy { std::string feature_id; PatternPlacement placement; };
struct ThroughHoleTool { ProfilePadSpec definition; std::vector<HoleToolCopy> copies; };

struct ToolBuild {
    bool private_boolean{false};
    std::vector<ThroughHoleTool> through_holes;
    // Only the non-deferred portion of a mixed pattern is copied as fixed BREP.
    TopoDS_Shape fixed_shape;
    std::vector<NamedShape> fixed_named;
    std::vector<NamedShape> region_named;
    TopoDS_Shape shape;
    std::vector<NamedShape> named;
    std::vector<TopologyLineage> generated;
    std::string feature_id;
    bool topology_history_complete{true};
    std::vector<std::string> diagnostics;
    size_t retained_charge = 0; // immutable shape estimate travels with checkpoints
    TopoDS_Shape retained_shape;
};

// A checkpoint freezes its construction context. Copying an index must not
// copy every earlier tool's names, generated lineage and Hole recipes again.
using ToolContext = std::map<std::string, std::shared_ptr<const ToolBuild>>;

SemanticTopologyRef profile_source(const ProfilePadSpec& spec, const std::string& slot,
                                   const std::string& source_id) {
    return {spec.profile_feature_id, slot + "/" + source_id, {source_id}};
}

void append_generated(ToolBuild& build, const SemanticTopologyRef& source,
                      const SemanticTopologyRef& result, const TopoDS_Shape& shape) {
    if (shape.IsNull())
        return;
    build.named.push_back({result, shape});
    build.generated.push_back({{source}, result, TopologyLineageKind::generated, {}});
}

template <typename Algorithm>
std::vector<NamedShape> map_named_shapes(const std::vector<NamedShape>& sources,
                                         Algorithm& algorithm, const TopoDS_Shape& result) {
    TopTools_IndexedMapOfShape members;
    TopExp::MapShapes(result, members);
    std::vector<NamedShape> mapped;
    mapped.reserve(sources.size());
    for (const auto& source : sources) {
        const auto type = source.shape.ShapeType();
        if (type != TopAbs_FACE && type != TopAbs_EDGE && type != TopAbs_VERTEX)
            continue;
        const auto append_images = [&](const TopTools_ListOfShape& images) {
            for (const auto& image : images)
                if (image.ShapeType() == type && members.Contains(image))
                    mapped.push_back({source.ref, image});
        };
        // Native builders may reuse the returned list on the next query.
        // Consume each list in order, including duplicate contributions.
        append_images(algorithm.Modified(source.shape));
        append_images(algorithm.Generated(source.shape));
        if (members.Contains(source.shape))
            mapped.push_back(source);
    }
    return mapped;
}

std::vector<NamedShape> map_named_history(const std::vector<NamedShape>& sources,
                                          const Handle(BRepTools_History)& history,
                                          const TopoDS_Shape& result) {
    return map_named_shapes(sources, *history, result);
}

// Pick the exact split cell adjacent to the entire profile cap. A remote cap
// surviving in that cell proves incomplete termination; sampling rays cannot
// establish this coverage contract.
struct AssociatedTrim { TopoDS_Shape shape; std::vector<NamedShape> names, caps; };
AssociatedTrim trim_associated_prism(const TopoDS_Shape& prism,
        const TopoDS_Shape& start, const TopoDS_Shape& far,
        const std::vector<NamedShape>& names, const TopoDS_Shape& stop,
        const std::vector<NamedShape>& stop_names) {
    BOPAlgo_Splitter split; split.SetNonDestructive(Standard_True);
    split.AddArgument(prism); split.AddTool(stop); split.Perform();
    if (split.HasErrors()) throw std::runtime_error("ASSOCIATED_TERMINATION_SPLIT_FAILED");
    const SemanticTopologyRef marker{"", "cap", {}};
    const auto starts=map_named_shapes(std::vector<NamedShape>{{marker,start}},split,split.Shape());
    if(starts.empty())throw std::runtime_error("ASSOCIATED_TERMINATION_START_HISTORY_MISSING");
    TopoDS_Shape chosen; std::size_t owners=0;
    for(TopExp_Explorer solid(split.Shape(),TopAbs_SOLID);solid.More();solid.Next()) {
        TopTools_IndexedMapOfShape faces;TopExp::MapShapes(solid.Current(),TopAbs_FACE,faces);
        const auto count=std::count_if(starts.begin(),starts.end(),[&](const auto& named){return faces.Contains(named.shape);});
        if(count) {
            if(count!=starts.size())throw std::invalid_argument("ASSOCIATED_TERMINATION_CROSSES_PROFILE");
            chosen=solid.Current();++owners;
        }
    }
    if(owners!=1)throw std::invalid_argument("ASSOCIATED_TERMINATION_AMBIGUOUS_START");
    if(!map_named_shapes(std::vector<NamedShape>{{marker,far}},split,chosen).empty())
        throw std::invalid_argument("ASSOCIATED_TERMINATION_INCOMPLETE_COVERAGE");
    auto caps=map_named_shapes(stop_names,split,chosen);
    TopTools_IndexedMapOfShape original_faces;TopExp::MapShapes(prism,TopAbs_FACE,original_faces);
    auto original=map_named_shapes(names,split,chosen);
    caps.erase(std::remove_if(caps.begin(),caps.end(),[&](const auto& cap){
        return cap.shape.ShapeType()!=TopAbs_FACE||std::any_of(original.begin(),original.end(),[&](const auto& member){return member.shape.ShapeType()==TopAbs_FACE&&member.shape.IsSame(cap.shape);});
    }),caps.end());
    if(caps.empty())throw std::runtime_error("ASSOCIATED_TERMINATION_CAP_HISTORY_MISSING");
    return {chosen,std::move(original),std::move(caps)};
}

// The centerline may run beyond the walls. Keep the unique void cell that
// touches the profile plane and is stopped by target material before the
// far cap. Exterior overhangs reach the far cap and are discarded.
AssociatedTrim trim_rib_to_material(const TopoDS_Shape& prism, const TopoDS_Shape& start,
        const TopoDS_Shape& far, const std::vector<NamedShape>& names,
        const TopoDS_Shape& body, const std::vector<NamedShape>& faces) {
    BRepAlgoAPI_Cut cut;
    TopTools_ListOfShape args, tools;
    args.Append(prism); tools.Append(body);
    cut.SetArguments(args); cut.SetTools(tools); cut.SetNonDestructive(true); cut.Build();
    if (!cut.IsDone() || cut.HasErrors() || cut.HasWarnings())
        throw std::runtime_error("RIB_MATERIAL_PARTITION_FAILED");
    TopoDS_Shape chosen;
    const SemanticTopologyRef marker{"", "cap", {}};
    const std::vector<NamedShape> start_cap{{marker,start}}, far_cap{{marker,far}};
    for (TopExp_Explorer solids(cut.Shape(), TopAbs_SOLID); solids.More(); solids.Next()) {
        const auto& cell = solids.Current();
        if (map_named_shapes(start_cap, cut, cell).empty() ||
            !map_named_shapes(far_cap, cut, cell).empty()) continue;
        if (!chosen.IsNull()) throw std::invalid_argument("RIB_AMBIGUOUS_MATERIAL_STOP");
        chosen = cell;
    }
    if (chosen.IsNull()) throw std::invalid_argument("RIB_MATERIAL_STOP_MISSING");
    auto caps = map_named_shapes(faces, cut, chosen);
    if (caps.empty()) throw std::runtime_error("RIB_CONTACT_HISTORY_MISSING");
    return {chosen, map_named_shapes(names, cut, chosen), std::move(caps)};
}

// Keep the support frame fixed. An oblique sweep changes the ray, not
// the plane in which the profile and all its holes were defined.
gp_Vec extrusion_ray(const ProfilePadSpec& spec, const ProfileFrame& frame) {
    const auto& v = spec.extrusion_direction;
    gp_Vec ray(v.x, v.y, v.z);
    if (v.x == 0 && v.y == 0 && v.z == 0) ray = gp_Vec(frame.normal);
    if (!std::isfinite(ray.Magnitude()) || ray.Magnitude() < 1e-12)
        throw std::invalid_argument("EXTRUSION_DIRECTION_INVALID");
    ray.Normalize();
    if (std::abs(ray.Dot(gp_Vec(frame.normal))) < 1e-8)
        throw std::invalid_argument("EXTRUSION_DIRECTION_IN_PROFILE");
    return spec.reversed ? ray.Reversed() : ray;
}

// Exact face and edges from a single frozen, named B-Rep. The edge vector
// pairs with temporary curve descriptions, never with persistent ordinals.
struct FaceProfile {
    TopoDS_Face face;
    gp_Pnt origin;
    std::vector<TopoDS_Edge> edges;
};
ToolBuild make_profile_tool(const ProfilePadSpec& spec,
        const TopoDS_Shape& termination_shape={}, const std::vector<NamedShape>& termination_names={}, const FaceProfile* exact=nullptr) {
    if (spec.regions.empty())
        throw std::invalid_argument("solid feature requires at least one profile region");
    const std::string generator = spec.generator.empty() ? "LINEAR_EXTRUDE" : spec.generator;
    if (generator == "LINEAR_EXTRUDE") {
        if(spec.extent!="TO_PLANE"&&spec.extent!="TO_NEXT" && spec.extent!="TO_LAST"&&spec.extent!="TO_SURFACE") validate_positive(spec.pad_length, "extrude length");
    } else if (generator == "REVOLVE") {
        validate_positive(spec.revolve_angle, "revolve angle");
        if (spec.revolve_angle > 2.0 * 3.14159265358979323846 + 1.0e-12)
            throw std::invalid_argument("revolve angle must not exceed 2*pi");
        if (std::hypot(spec.axis_end.x - spec.axis_start.x, spec.axis_end.y - spec.axis_start.y) <=
            1.0e-9)
            throw std::invalid_argument("revolve axis is degenerate");
    } else {
        throw std::invalid_argument("unsupported solid generator: " + generator);
    }
    const ProfileFrame frame = profile_frame(spec);
    ToolBuild result;
    result.feature_id = spec.feature_id;
    std::map<std::string,std::vector<SemanticTopologyRef>> origins;
    if(spec.profile_origins.size()>32768)throw std::invalid_argument("DERIVED_PROFILE_ORIGIN_BUDGET");
    for(const auto& origin:spec.profile_origins) {
        if(origin.derived_id.empty()||origin.sources.empty()||origin.sources.size()>512||origins.count(origin.derived_id))throw std::invalid_argument("DERIVED_PROFILE_ORIGIN_INVALID");
        auto& refs=origins[origin.derived_id];
        for(const auto& source:origin.sources) {
            if(source.feature_id.empty()||source.output_slot.empty()||source.source_ids.empty())throw std::invalid_argument("DERIVED_PROFILE_ORIGIN_INVALID");
            refs.push_back({source.feature_id,source.output_slot,source.source_ids});
        }
    }
    const auto source_refs=[&](const SemanticTopologyRef& source) {
        std::vector<SemanticTopologyRef> refs;
        if(origins.empty())return std::vector<SemanticTopologyRef>{source};
        for(const auto& id:source.source_ids) {
            const auto found=origins.find(id);if(found==origins.end())throw std::invalid_argument("DERIVED_PROFILE_ORIGIN_MISSING");
            refs.insert(refs.end(),found->second.begin(),found->second.end());
        }
        const auto key=[](const auto& ref){return std::tie(ref.feature_id,ref.output_slot,ref.source_ids);};
        std::sort(refs.begin(),refs.end(),[&](const auto& x,const auto& y){return key(x)<key(y);});
        refs.erase(std::unique(refs.begin(),refs.end(),[&](const auto& x,const auto& y){return key(x)==key(y);}),refs.end());
        return refs;
    };
    const auto record_profile=[&](ToolBuild& build,const SemanticTopologyRef& source,const SemanticTopologyRef& output,const TopoDS_Shape& shape) {
        if(shape.IsNull())return;
        build.named.push_back({output,shape});build.generated.push_back({source_refs(source),output,TopologyLineageKind::generated,{}});
    };
    for (const auto& region : spec.regions) {
        std::vector<std::pair<const ProfileCurveSpec*, TopoDS_Edge>> profile_edges;
        auto local = frame;
        if (gp_Vec(region.source_normal.x, region.source_normal.y, region.source_normal.z).Magnitude() > 0) {
            ProfilePadSpec source;
            source.plane_origin = region.source_origin;
            source.plane_normal = region.source_normal;
            source.plane_u_direction = region.source_u;
            local = profile_frame(source);
            if (!local.normal.IsParallel(frame.normal, 1e-9) ||
                std::abs(gp_Vec(frame.origin, local.origin).Dot(gp_Vec(frame.normal))) > 1e-7)
                throw std::invalid_argument("EXTRUSION_PROFILES_NOT_COPLANAR");
        }
        const auto build_wire = [&](const ProfileLoopSpec& loop) {
            BRepBuilderAPI_MakeWire wire;
            for (const auto& curve : loop.curves) {
                auto edge = make_profile_edge(curve, local);
                wire.Add(edge);
                if (!wire.IsDone()) throw std::invalid_argument("PROFILE_WIRE_INVALID");
                profile_edges.emplace_back(&curve, wire.Edge());
            }
            if (!wire.IsDone())
                throw std::runtime_error("profile wire construction failed: " + loop.id);
            return wire.Wire();
        };
        TopoDS_Face profile_face;
        if (exact) {
            gp_Trsf shift;
            shift.SetTranslation(gp_Vec(exact->origin, frame.origin));
            const TopLoc_Location location(shift);
            profile_face = TopoDS::Face(exact->face.Moved(location));
            for (std::size_t n = 0; n < exact->edges.size(); ++n)
                profile_edges.emplace_back(&region.outer.curves.at(n),
                                           TopoDS::Edge(exact->edges[n].Moved(location)));
        } else {
            // Keep the declared sketch frame as the face parameter orientation;
            // automatic plane inference can flip it for a reversed closed curve and
            // thereby turn the formally oriented hole into a second outer wire.
            BRepBuilderAPI_MakeFace face_builder(
                gp_Pln(gp_Ax3(local.origin, local.normal, local.u_direction)),
                build_wire(region.outer), true);
            for (const auto& hole : region.holes)
                face_builder.Add(build_wire(hole));
            face_builder.Build();
            if (!face_builder.IsDone() || !BRepCheck_Analyzer(face_builder.Face()).IsValid())
                throw std::runtime_error("profile face is invalid: " + region.id);
            profile_face = face_builder.Face();
        }
        std::vector<TopoDS_Edge> face_edges;
        for (TopExp_Explorer edge(profile_face, TopAbs_EDGE); edge.More(); edge.Next())
            face_edges.push_back(TopoDS::Edge(edge.Current()));
        if (face_edges.size() != profile_edges.size())
            throw std::runtime_error("profile face boundary identity mismatch: " + region.id);
        std::vector<TopoDS_Edge> named_face_edges;
        for (const auto& [curve, source_edge] : profile_edges) {
            (void)curve;
            const auto found=std::find_if(face_edges.begin(),face_edges.end(),[&](const auto& edge){return edge.IsSame(source_edge);});
            if(found==face_edges.end())throw std::runtime_error("profile edge construction history missing: "+region.id);
            named_face_edges.push_back(*found);
        }
        struct NamedProfileVertex {
            TopoDS_Vertex shape;
            std::vector<std::string> endpoint_ids;
        };
        std::vector<NamedProfileVertex> profile_vertices;
        const auto add_profile_vertex = [&](const TopoDS_Vertex& vertex,
                                            const std::string& endpoint_id) {
            auto existing = std::find_if(profile_vertices.begin(), profile_vertices.end(),
                                         [&](const auto& value) {
                                             return value.shape.IsSame(vertex);
                                         });
            if (existing == profile_vertices.end()) {
                profile_vertices.push_back({vertex, {endpoint_id}});
            } else {
                existing->endpoint_ids.push_back(endpoint_id);
            }
        };
        for (std::size_t edge_index = 0; edge_index < profile_edges.size(); ++edge_index) {
            TopoDS_Vertex first;
            TopoDS_Vertex last;
            TopExp::Vertices(named_face_edges[edge_index], first, last);
            if (first.IsNull() || last.IsNull())
                continue;
            const auto* curve = profile_edges[edge_index].first;
            const bool negative=(curve->kind=="ARC"||curve->kind=="ELLIPTICAL_ARC")&&curve->end_angle<curve->start_angle;
            add_profile_vertex(negative?last:first, curve->entity_id + "/START");
            add_profile_vertex(negative?first:last, curve->entity_id + "/END");
        }
        for (auto& vertex : profile_vertices) {
            std::sort(vertex.endpoint_ids.begin(), vertex.endpoint_ids.end());
            vertex.endpoint_ids.erase(
                std::unique(vertex.endpoint_ids.begin(), vertex.endpoint_ids.end()),
                vertex.endpoint_ids.end());
        }
        const auto name_sweep = [&](auto& prism) {
            const auto start_ref =
                SemanticTopologyRef{spec.feature_id, "START_CAP/" + region.id, {region.id}};
            const auto end_ref =
                SemanticTopologyRef{spec.feature_id, "END_CAP/" + region.id, {region.id}};
            record_profile(result, profile_source(spec, "PROFILE_REGION", region.id), start_ref,
                             prism.FirstShape());
            record_profile(result, profile_source(spec, "PROFILE_REGION", region.id), end_ref,
                             prism.LastShape());
            for (std::size_t edge_index = 0; edge_index < profile_edges.size(); ++edge_index) {
                const auto* curve = profile_edges[edge_index].first;
                const auto side_ref =
                    SemanticTopologyRef{spec.feature_id,
                                        "SIDE_FROM_PROFILE_EDGE/" + curve->entity_id,
                                        {region.id, curve->entity_id}};
                const auto source_ref = profile_source(spec, "PROFILE_EDGE", curve->entity_id);
                const auto sides = prism.Generated(named_face_edges[edge_index]);
                for (TopTools_ListIteratorOfListOfShape it(sides); it.More(); it.Next()) {
                    record_profile(result, source_ref, side_ref, it.Value());
                }
                record_profile(
                    result, source_ref,
                    {spec.feature_id, "START_BOUNDARY_FROM_PROFILE_EDGE/" + curve->entity_id,
                     {region.id, curve->entity_id}},
                    prism.FirstShape(named_face_edges[edge_index]));
                record_profile(
                    result, source_ref,
                    {spec.feature_id, "END_BOUNDARY_FROM_PROFILE_EDGE/" + curve->entity_id,
                     {region.id, curve->entity_id}},
                    prism.LastShape(named_face_edges[edge_index]));
            }
            for (const auto& vertex : profile_vertices) {
                std::ostringstream identity;
                for (const auto& endpoint : vertex.endpoint_ids)
                    identity << endpoint << '\0';
                const auto suffix = make_geometry_id(identity.str()).substr(7, 16);
                const SemanticTopologyRef source_ref{
                    spec.profile_feature_id, "PROFILE_VERTEX/" + suffix, vertex.endpoint_ids};
                record_profile(
                    result, source_ref,
                    {spec.feature_id, "START_VERTEX_FROM_PROFILE_ENDPOINTS/" + suffix,
                     vertex.endpoint_ids},
                    prism.FirstShape(vertex.shape));
                record_profile(
                    result, source_ref,
                    {spec.feature_id, "END_VERTEX_FROM_PROFILE_ENDPOINTS/" + suffix,
                     vertex.endpoint_ids},
                    prism.LastShape(vertex.shape));
                const auto vertical = prism.Generated(vertex.shape);
                for (TopTools_ListIteratorOfListOfShape it(vertical); it.More(); it.Next())
                    record_profile(
                        result, source_ref,
                        {spec.feature_id, "VERTICAL_FROM_PROFILE_ENDPOINTS/" + suffix,
                         vertex.endpoint_ids},
                        it.Value());
            }
        };
        TopoDS_Shape generated;
        if (generator == "LINEAR_EXTRUDE") {
            gp_Vec direction = extrusion_ray(spec, frame);
            double length=spec.pad_length;
            gp_Pln termination;
            const bool associated=spec.extent=="TO_NEXT" || spec.extent=="TO_LAST"||spec.extent=="TO_SURFACE";
            TopoDS_Shape stop=termination_shape;auto stop_names=termination_names;
            if(associated) {
                if(stop.IsNull()||stop_names.empty())throw std::invalid_argument("ASSOCIATED_TERMINATION_TARGET_MISSING");
                if(stop_names.size()>4096)throw std::invalid_argument("ASSOCIATED_TERMINATION_FACE_BUDGET");
                Bnd_Box box;BRepBndLib::AddOptimal(stop,box,Standard_False,Standard_False);
                if(box.IsVoid()||box.IsOpen())throw std::invalid_argument("ASSOCIATED_TERMINATION_UNBOUNDED_SOURCE");
                const auto bounds=to_bbox(box);double high=0;
                for(double x:{bounds.min.x,bounds.max.x})for(double y:{bounds.min.y,bounds.max.y})for(double z:{bounds.min.z,bounds.max.z})
                    high=std::max(high,gp_Vec(frame.origin,gp_Pnt(x,y,z)).Dot(gp_Vec(frame.normal)) / direction.Dot(gp_Vec(frame.normal)));
                length=high+std::abs(spec.end_offset)+std::max(1.0,high*.01);
                if(high<=1e-7)throw std::invalid_argument("ASSOCIATED_TERMINATION_TARGET_BEHIND");
                if(spec.extent=="TO_SURFACE") {
                    // The selected face supplies its exact underlying surface,
                    // including its location. Its trimming wire is not a limit.
                    if(stop.ShapeType()!=TopAbs_FACE)throw std::invalid_argument("TO_SURFACE_REQUIRES_FACE");
                    const auto surface=BRep_Tool::Surface(TopoDS::Face(stop));
                    BRepBuilderAPI_MakeFace support(surface,1e-7);
                    if(!support.IsDone())throw std::invalid_argument("TO_SURFACE_SUPPORT_FAILED");
                    stop=support.Face();stop_names={{termination_names.front().ref,stop}};
                }
            }
            if(spec.extent=="TO_PLANE") {
                for(double v : {spec.termination_origin.x,spec.termination_origin.y,spec.termination_origin.z,
                                spec.termination_normal.x,spec.termination_normal.y,spec.termination_normal.z})
                    if(!std::isfinite(v))throw std::invalid_argument("TO_PLANE_FRAME_INVALID");
                gp_Vec n(spec.termination_normal.x,spec.termination_normal.y,spec.termination_normal.z);
                if(n.Magnitude()<1e-12)throw std::invalid_argument("TO_PLANE_FRAME_INVALID");
                termination=gp_Pln(gp_Pnt(spec.termination_origin.x,spec.termination_origin.y,spec.termination_origin.z).Translated(direction.Multiplied(spec.end_offset)),gp_Dir(n));
                const double denominator=gp_Vec(termination.Axis().Direction()).Dot(direction);
                if(std::abs(denominator)<1e-10)throw std::invalid_argument("TO_PLANE_DIRECTION_PARALLEL");
                // Tight OCCT bounds of the exact face in the target frame bound
                // the linear ray-plane distance over every selected region.
                gp_Trsf to_target;to_target.SetTransformation(termination.Position());
                BRepBuilderAPI_Transform transformed(profile_face,to_target,Standard_True);
                Bnd_Box bounds;BRepBndLib::AddOptimal(transformed.Shape(),bounds,Standard_False,Standard_False);
                double xmin,ymin,zmin,xmax,ymax,zmax;bounds.Get(xmin,ymin,zmin,xmax,ymax,zmax);
                const double first=-zmin/denominator,last=-zmax/denominator;
                const double low=std::min(first,last),high=std::max(first,last);
                const double tolerance=std::max(1e-7,topology_linear_tolerance_meters*1000);
                if(!std::isfinite(low)||!std::isfinite(high))throw std::invalid_argument("TO_PLANE_DISTANCE_INVALID");
                if(high<=tolerance)throw std::invalid_argument(high < -tolerance ? "TO_PLANE_TARGET_BEHIND" : "TO_PLANE_ZERO_THICKNESS");
                if(low<=tolerance)throw std::invalid_argument("TO_PLANE_CROSSES_PROFILE");
                length=high+std::max(1.0,high*1e-6);
                if(!std::isfinite(length))throw std::invalid_argument("TO_PLANE_DISTANCE_INVALID");
            }
            direction.Multiply(length);
            BRepPrimAPI_MakePrism prism(profile_face, direction);
            prism.Build();
            if (!prism.IsDone())
                throw std::runtime_error("profile prism failed: " + region.id);
            generated = prism.Shape();
            const auto first_named=result.named.size();
            name_sweep(prism);
            if(associated) {
                const std::vector<NamedShape> region_names(result.named.begin()+first_named,result.named.end());
                if (spec.extent == "TO_LAST") {
                    // Find the cell connected to the far cap, then re-cut
                    // only at its material boundary to retain intervening gaps.
                    auto exterior = trim_associated_prism(generated, prism.LastShape(), prism.FirstShape(),
                                                          region_names, stop, stop_names);
                    BRep_Builder builder;
                    TopoDS_Compound last;
                    builder.MakeCompound(last);
                    for (const auto& cap : exterior.caps) builder.Add(last, cap.shape);
                    stop = last;
                    stop_names = std::move(exterior.caps);
                }
                auto trimmed = spec.rib
                    ? trim_rib_to_material(generated, prism.FirstShape(), prism.LastShape(), region_names, stop, stop_names)
                    : trim_associated_prism(generated, prism.FirstShape(), prism.LastShape(), region_names, stop, stop_names);
                if(spec.end_offset!=0) {
                    gp_Trsf move;move.SetTranslation(direction.Normalized().Multiplied(spec.end_offset));
                    BRep_Builder builder;TopoDS_Compound shifted;builder.MakeCompound(shifted);std::vector<NamedShape> shifted_names;
                    for(const auto& cap:trimmed.caps) {
                        BRepBuilderAPI_Transform transform(cap.shape,move,Standard_True);
                        builder.Add(shifted,transform.Shape());shifted_names.push_back({cap.ref,transform.Shape()});
                    }
                    trimmed=trim_associated_prism(generated,prism.FirstShape(),prism.LastShape(),region_names,shifted,shifted_names);
                }
                const SemanticTopologyRef cap_ref{spec.feature_id,"END_CAP/"+region.id,{region.id}};
                TopTools_IndexedMapOfShape cap_edges,cap_vertices;
                for(const auto& cap:trimmed.caps) {
                    trimmed.names.push_back({cap_ref,cap.shape});
                    auto sources=source_refs(profile_source(spec,"PROFILE_REGION",region.id));sources.push_back(cap.ref);
                    result.generated.push_back({std::move(sources),cap_ref,TopologyLineageKind::generated,{}});
                    TopExp::MapShapes(cap.shape,TopAbs_EDGE,cap_edges);TopExp::MapShapes(cap.shape,TopAbs_VERTEX,cap_vertices);
                }
                std::vector<NamedShape> ends;
                for(const auto& source:trimmed.names) {
                    const std::string side="SIDE_FROM_PROFILE_EDGE/",vertical="VERTICAL_FROM_PROFILE_ENDPOINTS/";
                    if(source.ref.output_slot.rfind(side,0)==0)for(TopExp_Explorer e(source.shape,TopAbs_EDGE);e.More();e.Next())if(cap_edges.Contains(e.Current()))
                        ends.push_back({{spec.feature_id,"END_BOUNDARY_FROM_PROFILE_EDGE/"+source.ref.output_slot.substr(side.size()),source.ref.source_ids},e.Current()});
                    if(source.ref.output_slot.rfind(vertical,0)==0)for(TopExp_Explorer v(source.shape,TopAbs_VERTEX);v.More();v.Next())if(cap_vertices.Contains(v.Current()))
                        ends.push_back({{spec.feature_id,"END_VERTEX_FROM_PROFILE_ENDPOINTS/"+source.ref.output_slot.substr(vertical.size()),source.ref.source_ids},v.Current()});
                }
                trimmed.names.insert(trimmed.names.end(),ends.begin(),ends.end());
                result.named.erase(result.named.begin()+first_named,result.named.end());
                result.named.insert(result.named.end(),trimmed.names.begin(),trimmed.names.end());generated=trimmed.shape;
            }
            if(spec.extent=="TO_PLANE") {
                const TopoDS_Face cap=BRepBuilderAPI_MakeFace(termination).Face();
                const gp_Pnt start=BRep_Tool::Pnt(TopExp::FirstVertex(face_edges.front()));
                const auto half=BRepPrimAPI_MakeHalfSpace(cap,start).Solid();
                BRepAlgoAPI_Common clip;clip.SetNonDestructive(Standard_True);
                TopTools_ListOfShape arguments,tools;arguments.Append(generated);tools.Append(half);
                clip.SetArguments(arguments);clip.SetTools(tools);clip.Build();
                if(!clip.IsDone()||clip.Shape().IsNull())throw std::runtime_error("TO_PLANE_TRIM_FAILED");
                std::vector<NamedShape> region_names(result.named.begin()+first_named,result.named.end());
                auto named=map_named_shapes(region_names,clip,clip.Shape());
                const SemanticTopologyRef cap_ref{spec.feature_id,"END_CAP/"+region.id,{region.id}};
                auto caps=map_named_shapes(std::vector<NamedShape>{{cap_ref,cap}},clip,clip.Shape());
                if(caps.empty())throw std::runtime_error("TO_PLANE_CAP_HISTORY_MISSING");
                TopTools_IndexedMapOfShape cap_edges,cap_vertices;
                for(const auto& face:caps){TopExp::MapShapes(face.shape,TopAbs_EDGE,cap_edges);TopExp::MapShapes(face.shape,TopAbs_VERTEX,cap_vertices);}
                std::vector<NamedShape> ends;
                for(const auto& source:named) {
                    const std::string side_prefix="SIDE_FROM_PROFILE_EDGE/",vertical_prefix="VERTICAL_FROM_PROFILE_ENDPOINTS/";
                    if(source.ref.output_slot.rfind(side_prefix,0)==0) {
                        for(TopExp_Explorer edge(source.shape,TopAbs_EDGE);edge.More();edge.Next())if(cap_edges.Contains(edge.Current()))
                            ends.push_back({{spec.feature_id,"END_BOUNDARY_FROM_PROFILE_EDGE/"+source.ref.output_slot.substr(side_prefix.size()),source.ref.source_ids},edge.Current()});
                    } else if(source.ref.output_slot.rfind(vertical_prefix,0)==0) {
                        for(TopExp_Explorer vertex(source.shape,TopAbs_VERTEX);vertex.More();vertex.Next())if(cap_vertices.Contains(vertex.Current()))
                            ends.push_back({{spec.feature_id,"END_VERTEX_FROM_PROFILE_ENDPOINTS/"+source.ref.output_slot.substr(vertical_prefix.size()),source.ref.source_ids},vertex.Current()});
                    }
                }
                named.insert(named.end(),caps.begin(),caps.end());named.insert(named.end(),ends.begin(),ends.end());
                result.named.erase(result.named.begin()+first_named,result.named.end());
                result.named.insert(result.named.end(),named.begin(),named.end());
                generated=clip.Shape();
            }
        } else {
            const gp_Pnt start = profile_point(frame, spec.axis_start);
            const gp_Pnt end = profile_point(frame, spec.axis_end);
            gp_Dir direction(gp_Vec(start, end));
            if (spec.reversed)
                direction.Reverse();
            BRepPrimAPI_MakeRevol revolve(profile_face, gp_Ax1(start, direction),
                                          spec.revolve_angle, Standard_True);
            revolve.Build();
            if (!revolve.IsDone())
                throw std::runtime_error("profile revolve failed: " + region.id);
            generated = revolve.Shape();
            const auto first_named = result.named.size();
            name_sweep(revolve);
            // Full turns merge seams; points/edges on the rotation axis can also
            // disappear. OCCT returns helper shapes for these source vertices.
            // Retain only actual generated-region members, including vertex refs
            // whose source IDs are endpoint IDs rather than the region ID.
            TopTools_IndexedMapOfShape members;
            TopExp::MapShapes(generated, members);
            result.named.erase(std::remove_if(result.named.begin() + first_named, result.named.end(),
                                              [&](const auto& named) {
                                                  return !members.Contains(named.shape);
                                              }),
                               result.named.end());
        }
        if (generated.IsNull() || !BRepCheck_Analyzer(generated).IsValid())
            throw std::runtime_error("generated solid tool is invalid: " + region.id);
        if (result.shape.IsNull())
            result.shape = generated;
        else {
            BRepAlgoAPI_Fuse fuse(result.shape, generated);
            fuse.Build();
            if (!fuse.IsDone())
                throw std::runtime_error("profile tool region fuse failed");
            result.named = map_named_shapes(result.named, fuse, fuse.Shape());
            result.shape = fuse.Shape();
        }
    }
    return result;
}

std::string ref_key(const SemanticTopologyRef& ref);
bool topology_contains(const TopoDS_Shape& owner, const TopoDS_Shape& member);

// Preserve the same history interface for moving frames and pure translation.
// MakePipe does not implement a fixed trihedron. MakePipeShell exposes the
// explicit Ax2 law and per-generator history, including the original wires.
class SolidSweepPipe {
    std::unique_ptr<BRepOffsetAPI_MakePipe> rotating;
    std::unique_ptr<BRepOffsetAPI_MakePipeShell> fixed;
    TopoDS_Shape first, last;
    int spans = 0;

    TopoDS_Shape cap(const TopoDS_Shape& boundary) {
        if (boundary.IsNull())
            throw std::invalid_argument("SWEEP_FIXED_CAP_HISTORY_MISSING");
        if (boundary.ShapeType() == TopAbs_FACE)
            return boundary;
        TopTools_IndexedMapOfShape edges;
        TopExp::MapShapes(boundary, TopAbs_EDGE, edges);
        for (TopExp_Explorer it(fixed->Shape(), TopAbs_FACE); it.More(); it.Next()) {
            TopTools_IndexedMapOfShape face_edges;
            TopExp::MapShapes(it.Current(), TopAbs_EDGE, face_edges);
            if (edges.Extent() != face_edges.Extent() || edges.IsEmpty())
                continue;
            int i = 1;
            while (i <= edges.Extent() && face_edges.Contains(edges(i)))
                ++i;
            if (i > edges.Extent())
                return it.Current();
        }
        throw std::invalid_argument("SWEEP_FIXED_CAP_HISTORY_MISSING");
    }

public:
    SolidSweepPipe(const TopoDS_Wire& path, const TopoDS_Face& face, const std::string& mode,
                   const ProfileFrame& frame) {
        if (mode != "FIXED") {
            rotating = std::make_unique<BRepOffsetAPI_MakePipe>(
                path, face, mode == "FRENET" ? GeomFill_IsFrenet : GeomFill_IsCorrectedFrenet,
                Standard_False);
            rotating->Build();
            return;
        }
        TopTools_IndexedMapOfShape wires, edges;
        TopExp::MapShapes(face, TopAbs_WIRE, wires);
        if (wires.Extent() != 1)
            throw std::invalid_argument("SWEEP_FIXED_SINGLE_LOOP_REQUIRED");
        TopExp::MapShapes(path, TopAbs_EDGE, edges);
        spans = edges.Extent();
        fixed = std::make_unique<BRepOffsetAPI_MakePipeShell>(path);
        fixed->SetMode(gp_Ax2(frame.origin, frame.normal, frame.u_direction));
        fixed->Add(BRepTools::OuterWire(face), Standard_False, Standard_False);
        fixed->Build();
        if (!fixed->IsDone() || !fixed->MakeSolid())
            throw std::invalid_argument("SWEEP_CONSTRUCTION_FAILED");
        first = cap(fixed->FirstShape());
        last = cap(fixed->LastShape());
    }
    bool IsDone() const { return fixed ? fixed->IsDone() : rotating->IsDone(); }
    TopoDS_Shape Shape() const { return fixed ? fixed->Shape() : rotating->Shape(); }
    TopoDS_Shape FirstShape() const { return fixed ? first : rotating->FirstShape(); }
    TopoDS_Shape LastShape() const { return fixed ? last : rotating->LastShape(); }
    TopoDS_Shape Generated(const TopoDS_Edge& path, const TopoDS_Edge& profile) const {
        if (!fixed)
            return rotating->Generated(path, profile);
        const auto sides = fixed->Generated(profile);
        const auto from_path = fixed->Generated(path);
        TopoDS_Shape result;
        for (const auto& side : sides) {
            if (side.ShapeType() != TopAbs_FACE)
                continue;
            if (spans > 1 &&
                std::none_of(from_path.begin(), from_path.end(),
                             [&](const auto& generated) { return side.IsSame(generated); }))
                continue;
            if (!result.IsNull())
                throw std::invalid_argument("SWEEP_FIXED_SIDE_HISTORY_AMBIGUOUS");
            result = side;
        }
        if (result.IsNull())
            throw std::invalid_argument("SWEEP_FIXED_SIDE_HISTORY_AMBIGUOUS");
        return result;
    }
};

ProfileFrame sweep_section_frame(const ProfilePadSpec& spec, const gp_Pnt& start,
                                 const gp_Vec& tangent) {
    auto frame = profile_frame(spec);
    if (!spec.sweep_path.align_profile)
        return frame;
    const gp_Vec normal(frame.normal), u(frame.u_direction);
    gp_Vec axis = normal.Crossed(tangent);
    gp_Trsf rotate;
    if (axis.Magnitude() > 1e-12)
        rotate.SetRotation(gp_Ax1(frame.origin, gp_Dir(axis)), normal.Angle(tangent));
    else if (normal.Dot(tangent) < 0)
        rotate.SetRotation(gp_Ax1(frame.origin, frame.u_direction), std::acos(-1.));
    const gp_Dir x(u.Transformed(rotate)), z(tangent);
    return {start, z, x, z.Crossed(x)};
}

// Parallel sections are disjoint only while the signed displacement along
// the initial tangent is strictly increasing. On a circular arc the tangent
// projection is sinusoidal. Positive ends less than pi apart must be in one positive half-wave.
void check_fixed_path(const TopoDS_Wire& wire, const gp_Vec& forward) {
    constexpr auto invalid = "SWEEP_FIXED_REQUIRES_FORWARD_PATH";
    for (BRepTools_WireExplorer it(wire); it.More(); it.Next()) {
        const auto edge = it.Current();
        BRepAdaptor_Curve curve(edge);
        const double sign = edge.Orientation() == TopAbs_REVERSED ? -1. : 1.;
        const double a = curve.FirstParameter(), b = curve.LastParameter();
        if (curve.GetType() != GeomAbs_Line && curve.GetType() != GeomAbs_Circle)
            throw std::invalid_argument(invalid);
        for (const auto u : {a, b}) {
            gp_Pnt point;
            gp_Vec tangent;
            curve.D1(u, point, tangent);
            if (sign * tangent.Normalized().Dot(forward) <= topology_angular_tolerance_radians)
                throw std::invalid_argument(invalid);
        }
        // A positive half-wave is strictly shorter than pi.
        if (curve.GetType() == GeomAbs_Circle && b - a >= std::acos(-1.))
            throw std::invalid_argument(invalid);
    }
}

struct ExactSweepSpine {
    TopoDS_Wire wire;
    gp_Pnt first;
    gp_Vec first_tangent, previous_tangent;
    std::vector<std::pair<TopoDS_Edge, SemanticTopologyRef>> edges;
};
ExactSweepSpine exact_sweep_spine(const SweepPathSpec& path, const PartRuntimeOptions* runtime) {
    auto source = detail::read_geometry_input(*path.exact_path);
    if (TopExp_Explorer(source.shape, TopAbs_FACE).More())
        throw std::invalid_argument("SWEEP_PATH_REQUIRES_CURVES");
    TopTools_IndexedMapOfShape input_edges;
    TopExp::MapShapes(source.shape, TopAbs_EDGE, input_edges);
    if (input_edges.Extent() < 1 || input_edges.Extent() > 256)
        throw std::invalid_argument("SWEEP_PATH_BUDGET");
    BRepBuilderAPI_MakeWire builder;
    std::vector<std::pair<TopoDS_Edge, SemanticTopologyRef>> edges;
    for (int i = 1; i <= input_edges.Extent(); ++i) {
        const auto e = TopoDS::Edge(input_edges(i));
        const auto n =
            std::find_if(source.named.begin(), source.named.end(),
                         [&](const auto& candidate) { return candidate.shape.IsSame(e); });
        if (n == source.named.end())
            throw std::invalid_argument("SWEEP_PATH_NAMING_INCOMPLETE");
        builder.Add(e);
        if (!builder.IsDone())
            throw std::invalid_argument("SWEEP_PATH_DISCONNECTED");
        edges.push_back({builder.Edge(), n->ref});
    }
    size_t count = 0;
    gp_Pnt first, last;
    gp_Vec first_tangent, previous_tangent;
    const auto spine = builder.Wire();
    for (BRepTools_WireExplorer it(spine); it.More(); it.Next()) {
        const auto e = it.Current();
        BRepAdaptor_Curve c(e);
        if(!detail::geometry_features::internally_g1(e,1e-7,topology_angular_tolerance_radians,runtime?runtime->cancelled:std::function<bool()>{}))throw std::invalid_argument("SWEEP_SPATIAL_PATH_REQUIRES_G1");
        const bool reversed = e.Orientation() == TopAbs_REVERSED;
        gp_Pnt a, z;
        gp_Vec ta, tz;
        c.D1(reversed ? c.LastParameter() : c.FirstParameter(), a, ta);
        c.D1(reversed ? c.FirstParameter() : c.LastParameter(), z, tz);
        if (reversed) {
            ta.Reverse();
            tz.Reverse();
        }
        if (ta.Magnitude() < 1e-10 || tz.Magnitude() < 1e-10)
            throw std::invalid_argument("SWEEP_PATH_SINGULAR");
        ta.Normalize();
        tz.Normalize();
        if (count) {
            if (a.Distance(last) > 1e-7)
                throw std::invalid_argument("SWEEP_PATH_DISCONNECTED");
            if (ta.Dot(previous_tangent) <= 0 ||
                ta.Crossed(previous_tangent).Magnitude() > topology_angular_tolerance_radians)
                throw std::invalid_argument("SWEEP_SPATIAL_PATH_REQUIRES_G1");
        } else {
            first = a;
            first_tangent = ta;
        }
        last = z;
        previous_tangent = tz;
        ++count;
    }
    if (count != edges.size())
        throw std::invalid_argument("SWEEP_PATH_BRANCHING");
    return {spine, first, first_tangent, previous_tangent, std::move(edges)};
}

ToolBuild make_exact_sweep_tool(const ProfilePadSpec& spec, const PartRuntimeOptions* runtime) {
    const auto& path = spec.sweep_path;
    if (!path.exact_path || !path.curves.empty() || spec.regions.empty())
        throw std::invalid_argument("SWEEP_EXACT_PATH_INVALID");
    const auto [spine, first, first_tangent, previous_tangent, edges] =
        exact_sweep_spine(path, runtime);
    if (path.frame_mode == "FIXED")
        check_fixed_path(spine, first_tangent);
    const bool closed = BRep_Tool::IsClosed(spine);
    if (closed &&
        (first_tangent.Dot(previous_tangent) <= 0 ||
         first_tangent.Crossed(previous_tangent).Magnitude() > topology_angular_tolerance_radians))
        throw std::invalid_argument("SWEEP_SPATIAL_PATH_REQUIRES_G1");
    const auto frame = sweep_section_frame(spec,first,first_tangent);
    if (gp_Vec(frame.normal).Crossed(first_tangent).Magnitude() >
            topology_angular_tolerance_radians ||
        std::abs(gp_Vec(frame.origin, first).Dot(gp_Vec(frame.normal))) > 1e-7)
        throw std::invalid_argument("SWEEP_PROFILE_MUST_BE_NORMAL_AT_PATH_START");
    ToolBuild tool;
    tool.feature_id = spec.feature_id;
    for (const auto& region : spec.regions) {
        if (runtime && runtime->cancelled && runtime->cancelled())
            throw std::runtime_error("EVALUATION_CANCELLED");
        std::vector<std::pair<std::string, TopoDS_Edge>> profile_edges;
        const auto loop = [&](const ProfileLoopSpec& l) {
            BRepBuilderAPI_MakeWire w;
            for (const auto& curve : l.curves) {
                w.Add(make_profile_edge(curve, frame));
                if (!w.IsDone())
                    throw std::invalid_argument("SWEEP_PROFILE_WIRE_INVALID");
                profile_edges.push_back({curve.entity_id, w.Edge()});
            }
            return w.Wire();
        };
        BRepBuilderAPI_MakeFace face(gp_Pln(gp_Ax3(frame.origin, frame.normal, frame.u_direction)),
                                     loop(region.outer), Standard_True);
        for (const auto& h : region.holes)
            face.Add(loop(h));
        face.Build();
        if (!face.IsDone() || !BRepCheck_Analyzer(face.Face()).IsValid())
            throw std::invalid_argument("SWEEP_PROFILE_INVALID");
        SolidSweepPipe pipe(spine,face.Face(),path.frame_mode,frame);
        if (!pipe.IsDone())
            throw std::invalid_argument("SWEEP_CONSTRUCTION_FAILED");
        ToolBuild part;
        part.feature_id = spec.feature_id;
        part.shape = pipe.Shape();
        const auto record = [&](const std::vector<SemanticTopologyRef>& sources,
                                const std::string& slot, const TopoDS_Shape& shape) {
            if (shape.IsNull() || !topology_contains(part.shape, shape))
                return;
            SemanticTopologyRef ref{spec.feature_id, slot, {}};
            for (const auto& source : sources) {
                ref.source_ids.push_back(source.feature_id + "/" + source.output_slot);
                ref.source_ids.insert(ref.source_ids.end(), source.source_ids.begin(),
                                      source.source_ids.end());
            }
            std::sort(ref.source_ids.begin(), ref.source_ids.end());
            ref.source_ids.erase(std::unique(ref.source_ids.begin(), ref.source_ids.end()),
                                 ref.source_ids.end());
            part.named.push_back({ref, shape});
            part.generated.push_back({sources, ref, TopologyLineageKind::generated, {}});
        };
        const auto source_region = profile_source(spec, "PROFILE_REGION", region.id);
        if (!closed) {
            record({source_region}, "START_CAP/" + region.id, pipe.FirstShape());
            record({source_region}, "END_CAP/" + region.id, pipe.LastShape());
        }
        for (const auto& path_edge : edges)
            for (const auto& profile_edge : profile_edges) {
                const auto slot = "SWEEP_SIDE/" +
                                  make_geometry_id(ref_key(path_edge.second)).substr(7) + "/" +
                                  profile_edge.first;
                record({path_edge.second, profile_source(spec, "PROFILE_EDGE", profile_edge.first)},
                       slot, pipe.Generated(path_edge.first, profile_edge.second));
            }
        if (tool.shape.IsNull())
            tool = std::move(part);
        else {
            BRepAlgoAPI_Fuse fuse(tool.shape, part.shape);
            fuse.Build();
            if (!fuse.IsDone())
                throw std::invalid_argument("SWEEP_REGION_FUSE_FAILED");
            tool.named.insert(tool.named.end(), part.named.begin(), part.named.end());
            tool.named = map_named_shapes(tool.named, fuse, fuse.Shape());
            tool.generated.insert(tool.generated.end(), part.generated.begin(),
                                  part.generated.end());
            tool.shape = fuse.Shape();
        }
    }
    if (tool.shape.IsNull() || !BRepCheck_Analyzer(tool.shape).IsValid() ||
        !BRepAlgoAPI_Check(tool.shape, Standard_True, Standard_True).IsValid())
        throw std::invalid_argument("SWEEP_SELF_INTERSECTION_OR_INVALID_SOLID");
    return tool;
}

ToolBuild make_sweep_tool(const ProfilePadSpec& spec, const PartRuntimeOptions* runtime) {
    const auto& path = spec.sweep_path;
    if ((path.frame_mode != "CORRECTED_FRENET" && path.frame_mode != "FRENET" && path.frame_mode != "FIXED") ||
        (path.corner_mode != "MITER" && path.corner_mode != "G1_ONLY"))
        throw std::invalid_argument("SWEEP_DEFINITION_INVALID");
    if (path.exact_path)
        return make_exact_sweep_tool(spec, runtime);
    if (path.sketch_id.empty() || path.chain_id.empty() || path.curves.empty() ||
        path.curves.size() > 256 || spec.regions.empty())
        throw std::invalid_argument("SWEEP_PATH_REQUIRED");
    ProfilePadSpec path_spec;
    path_spec.plane_origin = path.plane_origin;
    path_spec.plane_normal = path.plane_normal;
    path_spec.plane_u_direction = path.plane_u_direction;
    const auto path_frame = profile_frame(path_spec);
    BRepBuilderAPI_MakeWire wire;
    std::vector<TopoDS_Edge> path_edges;
    std::vector<gp_Pnt> starts,ends;std::vector<gp_Vec> tangents,end_tangents;
    bool lines=true,g1=true;
    for(const auto& c:path.curves) {
        auto edge=make_profile_edge(c,path_frame);
        BRepAdaptor_Curve curve(edge);gp_Pnt a,b;gp_Vec ta,tb;
        const bool backward=edge.Orientation()==TopAbs_REVERSED;
        curve.D1(backward?curve.LastParameter():curve.FirstParameter(),a,ta);
        curve.D1(backward?curve.FirstParameter():curve.LastParameter(),b,tb);
        if(backward){ta.Reverse();tb.Reverse();}
        if(ta.Magnitude()<1e-10||tb.Magnitude()<1e-10)throw std::invalid_argument("SWEEP_PATH_SINGULAR");
        ta.Normalize();tb.Normalize();
        if(!ends.empty()) {
            if(ends.back().Distance(a)>1e-7)throw std::invalid_argument("SWEEP_PATH_DISCONNECTED");
            if(end_tangents.back().Dot(ta)<=0||end_tangents.back().Crossed(ta).Magnitude()>topology_angular_tolerance_radians)g1=false;
        }
        starts.push_back(a);ends.push_back(b);tangents.push_back(ta);end_tangents.push_back(tb);
        if(!detail::geometry_features::internally_g1(edge,1e-7,topology_angular_tolerance_radians,runtime?runtime->cancelled:std::function<bool()>{}))g1=false;
        lines=lines&&c.kind=="LINE";
        wire.Add(edge);if(!wire.IsDone())throw std::invalid_argument("SWEEP_PATH_WIRE_INVALID");
        path_edges.push_back(wire.Edge());
    }
    if(path.closed) {
        if(ends.back().Distance(starts.front())>1e-7)throw std::invalid_argument("SWEEP_PATH_DISCONNECTED");
        if(end_tangents.back().Dot(tangents.front())<=0||end_tangents.back().Crossed(tangents.front()).Magnitude()>topology_angular_tolerance_radians)g1=false;
    }
    const auto frame=sweep_section_frame(spec,starts.front(),tangents.front());
    if(gp_Vec(frame.normal).Crossed(tangents.front()).Magnitude()>topology_angular_tolerance_radians||std::abs(gp_Vec(frame.origin,starts.front()).Dot(gp_Vec(frame.normal)))>1e-7)
        throw std::invalid_argument("SWEEP_PROFILE_MUST_BE_NORMAL_AT_PATH_START");
    if (path.frame_mode=="FIXED") {
        if (!g1) throw std::invalid_argument("SWEEP_FIXED_REQUIRES_FORWARD_PATH");
        check_fixed_path(wire.Wire(),tangents.front());
    }
    if(!g1&&(!lines||path.corner_mode!="MITER"))throw std::invalid_argument("SWEEP_G0_REQUIRES_LINE_MITER_OR_SKETCH_FILLET");
    std::size_t edges_count=0;for(const auto& r:spec.regions){edges_count+=r.outer.curves.size();for(const auto& h:r.holes)edges_count+=h.curves.size();}
    if(edges_count*path_edges.size()>4096)throw std::invalid_argument("SWEEP_COMPLEXITY_BUDGET");
    ToolBuild result;result.feature_id=spec.feature_id;
    auto merge=[&](ToolBuild part) {
        if(result.shape.IsNull()) {result=std::move(part);return;}
        BRepAlgoAPI_Fuse fuse(result.shape,part.shape);fuse.Build();if(!fuse.IsDone())throw std::invalid_argument("SWEEP_REGION_FUSE_FAILED");
        result.named.insert(result.named.end(),part.named.begin(),part.named.end());result.named=map_named_shapes(result.named,fuse,fuse.Shape());
        result.generated.insert(result.generated.end(),part.generated.begin(),part.generated.end());result.shape=fuse.Shape();
    };
    if(!g1) {
        // The miter section is the intersection of two exactly transported
        // prisms with their shared tangent-bisector plane. All identity mapping
        // below follows construction/Boolean history, without nearest geometry.
        for(std::size_t i=0;i<path_edges.size();++i) {
            if(runtime&&runtime->cancelled&&runtime->cancelled())throw std::runtime_error("CANCELLED");
            const auto& t=tangents[i];
            const double angle=std::atan2(gp_Vec(path_frame.normal).Dot(tangents.front().Crossed(t)),tangents.front().Dot(t));
            gp_Trsf rotation;rotation.SetRotation(gp_Ax1(starts.front(),path_frame.normal),angle);
            const auto section_origin=frame.origin.Transformed(rotation).Translated(gp_Vec(starts.front(),starts[i]));
            const auto n=frame.normal.Transformed(rotation),u=frame.u_direction.Transformed(rotation);
            double radius=1;for(const auto& r:spec.regions)for(const auto& c:r.outer.curves) {const auto e=make_profile_edge(c,frame);Bnd_Box box;BRepBndLib::Add(e,box);const auto b=to_bbox(box);for(double x:{b.min.x,b.max.x})for(double y:{b.min.y,b.max.y})for(double z:{b.min.z,b.max.z})radius=std::max(radius,gp_Pnt(x,y,z).Distance(starts.front()));}
            const bool has_start=i>0||path.closed,has_end=i+1<path_edges.size()||path.closed;
            gp_Vec sn=t,en=t;
            if(has_start)sn+=end_tangents[(i+path_edges.size()-1)%path_edges.size()];
            if(has_end)en+=tangents[(i+1)%path_edges.size()];
            if(sn.Magnitude()<1e-4||en.Magnitude()<1e-4)throw std::invalid_argument("SWEEP_MITER_REVERSAL");
            sn.Normalize();en.Normalize();const double cosine=std::min(std::abs(sn.Dot(t)),std::abs(en.Dot(t)));
            if(cosine<1e-4)throw std::invalid_argument("SWEEP_MITER_ANGLE_LIMIT");
            const double extra=has_start||has_end?2*radius/cosine+1:0;
            auto segment=spec;segment.generator="LINEAR_EXTRUDE";segment.extent="FINITE";segment.reversed=false;
            // The profile orientation may oppose the path tangent. Prism length
            // is positive, and the explicit reversed flag retains that intent.
            segment.reversed=n.Dot(gp_Dir(t))<0;
            const auto origin=section_origin.Translated(t.Multiplied(has_start?-extra:0));
            segment.plane_origin={origin.X(),origin.Y(),origin.Z()};segment.plane_normal={n.X(),n.Y(),n.Z()};segment.plane_u_direction={u.X(),u.Y(),u.Z()};
            segment.pad_length=starts[i].Distance(ends[i])+(has_start?extra:0)+(has_end?extra:0);
            auto part=make_profile_tool(segment);
            const auto path_id=path.curves[i].entity_id;
            for(auto& named:part.named){named.ref.output_slot="SWEEP_SEGMENT/"+path_id+"/"+named.ref.output_slot;named.ref.source_ids.push_back(path_id);}
            for(auto& lineage:part.generated){lineage.result.output_slot="SWEEP_SEGMENT/"+path_id+"/"+lineage.result.output_slot;lineage.result.source_ids.push_back(path_id);lineage.sources.push_back({path.sketch_id,"PATH_EDGE/"+path_id,{path_id}});}
            const auto clip=[&](const gp_Pnt& p,const gp_Vec& normal,bool start) {
                auto plane=BRepBuilderAPI_MakeFace(gp_Pln(p,gp_Dir(normal))).Face();
                auto half=BRepPrimAPI_MakeHalfSpace(plane, p.Translated(normal.Multiplied(start?1:-1))).Solid();
                auto source=part.named;
                const auto other=start?(i+path_edges.size()-1)%path_edges.size():(i+1)%path_edges.size();
                std::vector<std::string> ids{path_id,path.curves[other].entity_id};std::sort(ids.begin(),ids.end());
                const auto suffix=make_geometry_id(ids[0]+"\0"+ids[1]).substr(7,16);
                source.push_back({{spec.feature_id,"SWEEP_MITER/"+suffix,ids},plane});
                BRepAlgoAPI_Common common(part.shape,half);common.Build();if(!common.IsDone())throw std::invalid_argument("SWEEP_MITER_FAILED");
                part.named=map_named_shapes(source,common,common.Shape());part.shape=common.Shape();
                part.generated.push_back({{{path.sketch_id,"PATH_VERTEX/"+suffix,ids}},{spec.feature_id,"SWEEP_MITER/"+suffix,ids},TopologyLineageKind::generated,{}});
            };
            if(has_start)clip(starts[i],sn,true);if(has_end)clip(ends[i],en,false);
            merge(std::move(part));
        }
    } else {
        for(const auto& region:spec.regions) {
            if(runtime&&runtime->cancelled&&runtime->cancelled())throw std::runtime_error("CANCELLED");
            std::vector<std::pair<std::string,TopoDS_Edge>> edges;
            auto loop=[&](const ProfileLoopSpec& l){BRepBuilderAPI_MakeWire b;for(const auto& c:l.curves){b.Add(make_profile_edge(c,frame));if(!b.IsDone())throw std::invalid_argument("SWEEP_PROFILE_WIRE_INVALID");edges.push_back({c.entity_id,b.Edge()});}return b.Wire();};
            BRepBuilderAPI_MakeFace face(gp_Pln(gp_Ax3(frame.origin,frame.normal,frame.u_direction)),loop(region.outer),true);
            for(const auto& h:region.holes)face.Add(loop(h));face.Build();if(!face.IsDone()||!BRepCheck_Analyzer(face.Face()).IsValid())throw std::invalid_argument("SWEEP_PROFILE_INVALID");
            SolidSweepPipe pipe(wire.Wire(),face.Face(),path.frame_mode,frame);
            if(!pipe.IsDone())throw std::invalid_argument("SWEEP_CONSTRUCTION_FAILED");
            ToolBuild part;part.feature_id=spec.feature_id;part.shape=pipe.Shape();
            TopTools_IndexedMapOfShape members;TopExp::MapShapes(part.shape,members);
            const auto record=[&](std::vector<SemanticTopologyRef> inputs,const SemanticTopologyRef& out,const TopoDS_Shape& shape){if(!shape.IsNull()&&members.Contains(shape)){part.named.push_back({out,shape});part.generated.push_back({inputs,out,TopologyLineageKind::generated,{}});}};
            const SemanticTopologyRef source=profile_source(spec,"PROFILE_REGION",region.id);
            if(!path.closed) {record({source},{spec.feature_id,"START_CAP/"+region.id,{region.id}},pipe.FirstShape());record({source},{spec.feature_id,"END_CAP/"+region.id,{region.id}},pipe.LastShape());}
            for(std::size_t i=0;i<path_edges.size();++i)for(const auto& [id,edge]:edges) {
                const auto pid=path.curves[i].entity_id;const std::vector<SemanticTopologyRef> inputs{profile_source(spec,"PROFILE_EDGE",id),{path.sketch_id,"PATH_EDGE/"+pid,{pid}}};
                record(inputs,{spec.feature_id,"SWEEP_SIDE/"+pid+"/"+id,{region.id,pid,id}},pipe.Generated(path_edges[i],edge));
            }
            merge(std::move(part));
        }
    }
    if(result.shape.IsNull()||!BRepCheck_Analyzer(result.shape).IsValid()||!BRepAlgoAPI_Check(result.shape,Standard_True,Standard_True).IsValid())throw std::invalid_argument("SWEEP_SELF_INTERSECTION_OR_INVALID_SOLID");
    return result;
}

class PartProgress final : public Message_ProgressIndicator {
public:
    explicit PartProgress(std::function<bool()> cancelled):cancelled_(std::move(cancelled)){}
    Standard_Boolean UserBreak() override {
        if(cancelled_state_.load(std::memory_order_relaxed))return true;
        // OCCT can ask on every inner iteration and from several mesh threads.
        // Keep transport cancellation polling out of that hot loop.
        struct Poll {const PartProgress* owner=nullptr;unsigned remaining=0;};
        static thread_local Poll poll;
        if(poll.owner!=this){poll.owner=this;poll.remaining=0;}
        if(poll.remaining){--poll.remaining;return false;}
        poll.remaining=63;
        const auto now=std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
        auto due=next_poll_.load(std::memory_order_relaxed);
        if(now>=due&&next_poll_.compare_exchange_strong(due,now+16,std::memory_order_relaxed))
            if(cancelled_&&cancelled_())cancelled_state_.store(true,std::memory_order_relaxed);
        return cancelled_state_.load(std::memory_order_relaxed);
    }
    void Show(const Message_ProgressScope&,const Standard_Boolean) override {}
private:
    std::function<bool()> cancelled_;
    std::atomic<bool> cancelled_state_{false};
    std::atomic<int64_t> next_poll_{0};
};

// Request-owned facts are keyed by exact OCCT occurrence identity (including
// orientation). They never establish persistent topology identity.
struct ShapeFacts {
    struct NamedEvidence { std::string ref; const SelectionEvidence* value; };
    std::unordered_map<TopoDS_Shape, bool> materials;
    std::unordered_set<TopoDS_Shape> validated;
    bool allow_incremental_checks = false;
    std::unordered_map<TopoDS_Shape, SelectionEvidence> faces;
    std::unordered_map<TopoDS_Shape, NamedEvidence> named;
    std::function<bool()> cancelled;
    PartRuntimeStats* stats = nullptr;
    void check() const {
        if (cancelled && cancelled()) throw std::runtime_error("EVALUATION_CANCELLED");
    }
};

bool has_material(const TopoDS_Shape& shape, ShapeFacts* facts = nullptr) {
    if (facts) {
        facts->check();
        const auto known=facts->materials.find(shape);
        if (known!=facts->materials.end()) return known->second;
    }
    const bool result=detail::has_solid_material(shape,facts?facts->cancelled:std::function<bool()>{});
    if(facts)facts->materials.emplace(shape,result);
    return result;
}

bool has_material_difference(const TopoDS_Shape& left, const TopoDS_Shape& right,
                             ShapeFacts* facts = nullptr, double tolerance = Precision::Confusion()) {
    if(left.IsNull()) return false;
    if(right.IsNull()) return has_material(left,facts);
    BRepAlgoAPI_Cut difference;
    TopTools_ListOfShape arguments,tools;arguments.Append(left);tools.Append(right);
    difference.SetArguments(arguments);difference.SetTools(tools);
    difference.SetNonDestructive(Standard_True);
    const Handle(Message_ProgressIndicator) progress=new PartProgress(facts?facts->cancelled:std::function<bool()>{});
    difference.Build(progress->Start());
    if(facts)facts->check();
    if(!difference.IsDone()||difference.HasErrors())throw std::runtime_error("MATERIAL_DIFFERENCE_FAILED");
    std::vector<std::unique_ptr<BRepClass3d_SolidClassifier>> leftSolids,rightSolids;
    for(TopExp_Explorer it(left,TopAbs_SOLID);it.More();it.Next())leftSolids.push_back(std::make_unique<BRepClass3d_SolidClassifier>(it.Current()));
    for(TopExp_Explorer it(right,TopAbs_SOLID);it.More();it.Next())rightSolids.push_back(std::make_unique<BRepClass3d_SolidClassifier>(it.Current()));
    // Reclassify partition-cell witnesses against both original operands. OCCT
    // can label coincident-support cells as a Cut result even though they belong
    // to both operands; signed mass of such a cell is not a membership test.
    return detail::visit_solid_material(difference.Shape(),[&](const auto& point) {
        bool inside=false;
        for(const auto& solid:leftSolids){solid->Perform(point,tolerance);if(solid->State()==TopAbs_IN){inside=true;break;}}
        if(!inside)return false;
        for(const auto& solid:rightSolids){solid->Perform(point,tolerance);if(solid->State()!=TopAbs_OUT)return false;}
        return true;
    },facts?facts->cancelled:std::function<bool()>{},tolerance);
}

int solid_count(const TopoDS_Shape& shape) {
    TopTools_IndexedMapOfShape solids;
    TopExp::MapShapes(shape, TopAbs_SOLID, solids);
    return solids.Extent();
}

void validate_body_solid_set(const TopoDS_Shape& shape, ShapeFacts* facts = nullptr,
                             const TopoDS_Shape& predecessor = {}) {
    if(facts){facts->check();if(facts->validated.find(shape)!=facts->validated.end())return;}
    const auto started = std::chrono::steady_clock::now();
    if (shape.IsNull() || solid_count(shape) == 0)
        throw std::invalid_argument("EMPTY_RESULT: solid operation produced no material");
    const bool certified = facts && facts->allow_incremental_checks && !predecessor.IsNull() &&
                           facts->validated.count(predecessor);
    bool parallel = false;
    const auto analyzer_started = std::chrono::steady_clock::now();
    if (!detail::valid_body_boundary(shape, certified ? predecessor : TopoDS_Shape{},
                                     facts ? facts->cancelled : std::function<bool()>{}, parallel))
        throw std::runtime_error("INVALID_RESULT: solid operation produced invalid B-Rep");
    const auto topology_started = std::chrono::steady_clock::now();
    if (facts) facts->check();
    // A compound of several solids is legal. Loose faces, edges and vertices are
    // not Body material, even when the compound also contains valid solids.
    for (const auto type : {TopAbs_FACE, TopAbs_EDGE, TopAbs_VERTEX})
        if (TopExp_Explorer(shape, type, TopAbs_SOLID).More())
            throw std::invalid_argument("INVALID_RESULT: body contains topology outside solids");
    const auto material_started = std::chrono::steady_clock::now();
    for(TopExp_Explorer solids(shape,TopAbs_SOLID);solids.More();solids.Next())
        if(!has_material(solids.Current(),facts))
            throw std::invalid_argument("EMPTY_RESULT: solid operation produced no material");
    if (facts) {
        facts->validated.insert(shape);
        if (facts->stats) {
            auto& stats = *facts->stats;
            const auto ended = std::chrono::steady_clock::now();
            stats.solid_validation_ms += std::chrono::duration<double,std::milli>(ended-started).count();
            stats.brep_check_ms += std::chrono::duration<double,std::milli>(topology_started-analyzer_started).count();
            stats.solid_material_ms += std::chrono::duration<double,std::milli>(ended-material_started).count();
            stats.parallel_brep_checks += parallel;
        }
    }
}

struct BodyOperationResult {
    TopoDS_Shape shape;
    std::vector<NamedShape> named;
    std::vector<TopologyLineage> derived;
    std::vector<std::string> diagnostics;
    // Exact survivors of private input copies, not semantic modifications.
    std::vector<NamedShape> unchanged;
    bool validated = false;
};

bool same_ref(const SemanticTopologyRef& left, const SemanticTopologyRef& right) {
    return left.feature_id == right.feature_id && left.output_slot == right.output_slot &&
           left.source_ids == right.source_ids;
}

std::string ref_key(const SemanticTopologyRef& ref) {
    return detail::canonical_ref_key(ref);
}

ToolBuild make_hole_tool(const ProfilePadSpec& spec, const TopoDS_Shape& target,
                         const gp_Trsf& placement = gp_Trsf(), bool require_material=false,
                         const std::vector<NamedShape>& stock_names = {});
ToolBuild rebuild_through_hole(const ThroughHoleTool& source, const TopoDS_Shape& target);

gp_Trsf pattern_transform(const PatternPlacement& placement) {
    const auto& m = placement.matrix;
    gp_Trsf transform;
    transform.SetValues(m[0],m[1],m[2],m[3],m[4],m[5],m[6],m[7],m[8],m[9],m[10],m[11]);
    return transform;
}

ToolBuild transform_pattern_tool(const ToolBuild& source, const HoleToolCopy& copy) {
    BRepBuilderAPI_Transform algorithm(source.shape, pattern_transform(copy.placement), Standard_True);
    if (!algorithm.IsDone()) throw std::runtime_error("PATTERN_TRANSFORM_FAILED");
    ToolBuild output;
    output.feature_id = copy.feature_id;
    output.shape = algorithm.Shape();
    output.topology_history_complete = source.topology_history_complete;
    output.private_boolean = source.private_boolean;
    for (const auto& named : source.named) {
        const auto shape = algorithm.ModifiedShape(named.shape);
        if (shape.IsNull()) throw std::runtime_error("PATTERN_TRANSFORM_HISTORY_MISSING");
        SemanticTopologyRef ref{copy.feature_id,
            "MEMBER/"+std::to_string(copy.placement.slot)+"/"+make_geometry_id(ref_key(named.ref)),
            named.ref.source_ids};
        append_generated(output,named.ref,ref,shape);
    }
    return output;
}

// All stations share the same frozen curve input and one cumulative-length table.
// Traversal follows the declared wire. Reversal starts at the opposite end.
void resolve_pattern_path(ProfilePadSpec& spec, const PartRuntimeOptions& runtime) {
    if (!spec.pattern_path) return;
    const unsigned count = spec.pattern_path_count;
    if (count < 1 || count > 256) throw std::invalid_argument("PATTERN_PATH_COUNT_INVALID");
    auto input = *spec.pattern_path;
    const bool reverse = input.reversed;
    input.reversed = false;
    auto source = detail::read_geometry_input(input);
    if (TopExp_Explorer(source.shape, TopAbs_FACE).More())
        throw std::invalid_argument("PATTERN_PATH_REQUIRES_WIRE");
    TopTools_IndexedMapOfShape wires, edges;
    TopExp::MapShapes(source.shape, TopAbs_WIRE, wires);
    TopExp::MapShapes(source.shape, TopAbs_EDGE, edges);
    if (edges.IsEmpty() || edges.Extent() > 256 || wires.Extent() > 1)
        throw std::invalid_argument("PATTERN_PATH_REQUIRES_SINGLE_CHAIN");
    std::vector<TopoDS_Edge> ordered;
    if (edges.Extent() == 1) ordered.push_back(TopoDS::Edge(edges(1)));
    else {
        const auto wire=wires.Extent()==1?TopoDS::Wire(wires(1)):detail::geometry_features::wire(source.shape);
        for (BRepTools_WireExplorer it(wire); it.More(); it.Next()) ordered.push_back(it.Current());
    }
    if (ordered.size() != static_cast<size_t>(edges.Extent()))
        throw std::invalid_argument("PATTERN_PATH_REQUIRES_SINGLE_CHAIN");
    if (reverse) {
        std::reverse(ordered.begin(), ordered.end());
        for (auto& e : ordered) e.Reverse();
    }
    std::vector<double> ends;
    double total=0;
    for (const auto& e:ordered) {
        BRepAdaptor_Curve c(e);
        const double length=GCPnts_AbscissaPoint::Length(c,c.FirstParameter(),c.LastParameter(),1e-7);
        if (!(length>1e-7) || !std::isfinite(length)) throw std::invalid_argument("PATTERN_PATH_DEGENERATE");
        total+=length;ends.push_back(total);
    }
    const bool closed=TopExp::FirstVertex(ordered.front(),true).IsSame(TopExp::LastVertex(ordered.back(),true));
    auto point=[&](double distance){
        const size_t i=std::min<size_t>(std::lower_bound(ends.begin(),ends.end(),distance)-ends.begin(),ends.size()-1);
        const double local=distance-(i?ends[i-1]:0);
        BRepAdaptor_Curve c(ordered[i]);
        const bool reversed=ordered[i].Orientation()==TopAbs_REVERSED;
        const double a=reversed?c.LastParameter():c.FirstParameter(),b=reversed?c.FirstParameter():c.LastParameter();
        if(local<=0)return c.Value(a);
        if(distance>=ends[i])return c.Value(b);
        GCPnts_AbscissaPoint at(1e-7,c,reversed?-local:local,a);
        if(!at.IsDone())throw std::invalid_argument("PATTERN_PATH_ABSCISSA_FAILED");
        return c.Value(at.Parameter());
    };
    const auto start=point(0);
    for(auto& member:spec.pattern_placements){
        if(runtime.cancelled && runtime.cancelled())throw std::runtime_error("EVALUATION_CANCELLED");
        if(member.slot>=count)throw std::invalid_argument("PATTERN_PATH_SLOT_INVALID");
        const auto p=point(total*member.slot/(closed?count:std::max(1u,count-1)));
        member.matrix={1,0,0,p.X()-start.X(),0,1,0,p.Y()-start.Y(),0,0,1,p.Z()-start.Z()};
    }
}

ToolBuild make_pattern_tool(const ToolBuild& source, const ProfilePadSpec& spec,
                            const TopoDS_Shape& target) {
    if (spec.pattern_placements.empty() || spec.pattern_placements.size() > 256)
        throw std::invalid_argument("PATTERN_MEMBER_BUDGET");
    if (source.named.size() > 100000 / spec.pattern_placements.size() ||
        source.through_holes.size() > 100000 / spec.pattern_placements.size())
        throw std::invalid_argument("PATTERN_TOPOLOGY_BUDGET");
    if (!spec.pattern_result_mode.empty() && spec.pattern_result_mode!="COMBINE" && spec.pattern_result_mode!="MEMBER_TOOLS")
        throw std::invalid_argument("PATTERN_RESULT_MODE_INVALID");
    ToolBuild output;
    output.feature_id = spec.feature_id;
    output.topology_history_complete = source.topology_history_complete;
    output.private_boolean = source.private_boolean;
    BRep_Builder builder;
    TopoDS_Compound compound, fixed;
    builder.MakeCompound(compound);
    builder.MakeCompound(fixed);
    bool has_fixed = false;
    std::set<std::uint32_t> slots;
    bool seed = false;
    for (const auto& member : spec.pattern_placements) {
        if (member.slot >= 65536 || !slots.insert(member.slot).second)
            throw std::invalid_argument("PATTERN_SLOT_INVALID");
        const auto& m = member.matrix;
        for (const auto value : m)
            if (!std::isfinite(value)) throw std::invalid_argument("PATTERN_TRANSFORM_NON_FINITE");
        for (int a = 0; a < 3; ++a)
            for (int b = 0; b < 3; ++b) {
                double dot = 0;
                for (int c = 0; c < 3; ++c) dot += m[a*4+c]*m[b*4+c];
                if (std::abs(dot - (a == b ? 1.0 : 0.0)) > 1e-10)
                    throw std::invalid_argument("PATTERN_TRANSFORM_NOT_RIGID");
            }
        const double det = m[0]*(m[5]*m[10]-m[6]*m[9])-m[1]*(m[4]*m[10]-m[6]*m[8])+m[2]*(m[4]*m[9]-m[5]*m[8]);
        if (std::abs(std::abs(det)-1.0)>1e-10) throw std::invalid_argument("PATTERN_TRANSFORM_NOT_ISOMETRIC");
        if (member.slot == 0) {
            for (int i=0;i<12;++i)
                if (std::abs(m[i] - (i==0 || i==5 || i==10 ? 1.0 : 0.0))>1e-10)
                    throw std::invalid_argument("PATTERN_SEED_TRANSFORM_UNSUPPORTED");
            seed = true;
            continue; // The accepted upstream stage already contains the seed.
        }
        ToolBuild fixed_source;
        fixed_source.shape = source.through_holes.empty() ? source.shape : source.fixed_shape;
        fixed_source.named = source.through_holes.empty() ? source.named : source.fixed_named;
        fixed_source.topology_history_complete = source.topology_history_complete;
        if (!fixed_source.shape.IsNull()) {
            auto part = transform_pattern_tool(fixed_source, {spec.feature_id,member});
            builder.Add(compound,part.shape);
            builder.Add(fixed,part.shape);
            has_fixed = true;
            output.named.insert(output.named.end(),part.named.begin(),part.named.end());
            output.fixed_named.insert(output.fixed_named.end(),part.named.begin(),part.named.end());
            output.generated.insert(output.generated.end(),part.generated.begin(),part.generated.end());
        }
        for (auto recipe : source.through_holes) {
            if (spec.body_operation != "REMOVE" || recipe.definition.body_id != spec.body_id)
                throw std::invalid_argument("PATTERN_HOLE_TOOL_CONTRACT_INVALID");
            recipe.copies.push_back({spec.feature_id,member});
            // Every seed/member uses the identical immutable pre-pattern target.
            // Rebuild before transforming, then retain actual transform history.
            auto part = rebuild_through_hole(recipe,target);
            builder.Add(compound,part.shape);
            output.named.insert(output.named.end(),part.named.begin(),part.named.end());
            output.generated.insert(output.generated.end(),part.generated.begin(),part.generated.end());
            output.topology_history_complete &= part.topology_history_complete;
            if (output.named.size()>100000)
                throw std::invalid_argument("PATTERN_TOPOLOGY_BUDGET");
            output.through_holes.push_back(std::move(recipe));
        }
    }
    if (!seed) throw std::invalid_argument("PATTERN_SEED_SLOT_REQUIRED");
    if (slots.size()>1) output.shape=compound;
    if (has_fixed) output.fixed_shape=fixed;
    return output;
}

void sort_refs(std::vector<SemanticTopologyRef>& refs) {
    std::sort(refs.begin(), refs.end(), [](const auto& left, const auto& right) {
        return ref_key(left) < ref_key(right);
    });
}

// Geometry-only evidence: native tolerance/flags and serializer table order
// are not geometry. Include exact supports, placements, curve ranges and every
// trimmed pcurve (both periodic seams), with deterministic boundary ordering.
std::string boundary_evidence_digest(const TopoDS_Shape& shape) {
    const auto placement=[](std::ostream& out,const TopLoc_Location& location){
        const auto transform=location.Transformation();
        for(int r=1;r<=3;++r)for(int c=1;c<=4;++c)out<<transform.Value(r,c)<<',';
    };
    const auto edge_geometry=[&](const TopoDS_Edge& edge){
        std::ostringstream out;out.precision(17);TopLoc_Location location;double first,last;
        const auto curve=BRep_Tool::Curve(edge,location,first,last);
        out<<"edge|"<<BRep_Tool::Degenerated(edge)<<'|'<<first<<'|'<<last<<'|';placement(out,location);
        if(!curve.IsNull())GeomTools::Write(curve,out);
        std::vector<std::string> vertices;
        for(TopExp_Explorer it(edge,TopAbs_VERTEX);it.More();it.Next()){
            const auto point=BRep_Tool::Pnt(TopoDS::Vertex(it.Current()));std::ostringstream value;value.precision(17);value<<point.X()<<','<<point.Y()<<','<<point.Z();vertices.push_back(detail::canonical_geometry_numbers(value.str()));
        }
        std::sort(vertices.begin(),vertices.end());for(const auto& vertex:vertices)out<<'|'<<vertex;
        return detail::canonical_geometry_numbers(out.str());
    };
    if(shape.ShapeType()==TopAbs_EDGE)return make_geometry_id(edge_geometry(TopoDS::Edge(shape)));
    std::ostringstream out;out.precision(17);out<<"boundary-evidence-v8|";
    if(shape.ShapeType()==TopAbs_FACE){
        const auto face=TopoDS::Face(shape);TopLoc_Location location;const auto surface=BRep_Tool::Surface(face,location);
        out<<int(face.Orientation())<<'|'<<BRep_Tool::NaturalRestriction(face)<<'|';placement(out,location);GeomTools::Write(surface,out);
        std::vector<std::string> wires;
        for(TopExp_Explorer loops(face.Oriented(TopAbs_FORWARD),TopAbs_WIRE);loops.More();loops.Next()){
            std::vector<std::string> curves;
            for(TopExp_Explorer uses(loops.Current(),TopAbs_EDGE);uses.More();uses.Next()){
                const auto edge=TopoDS::Edge(uses.Current());double first,last;
                const auto pcurve=BRep_Tool::CurveOnSurface(edge,face,first,last);
                std::ostringstream curve;curve.precision(17);curve<<int(edge.Orientation())<<'|'<<edge_geometry(edge)<<'|'<<first<<'|'<<last<<'|';
                if(!pcurve.IsNull())GeomTools::Write(pcurve,curve);curves.push_back(make_geometry_id(detail::canonical_geometry_numbers(curve.str())));
            }
            std::sort(curves.begin(),curves.end());std::ostringstream wire;wire<<int(loops.Current().Orientation());for(const auto& curve:curves)wire<<'|'<<curve;wires.push_back(wire.str());
        }
        std::sort(wires.begin(),wires.end());for(const auto& wire:wires)out<<'|'<<wire;
    }else BRepTools::Write(shape,out,Standard_False,Standard_False,TopTools_FormatVersion_CURRENT);
    return make_geometry_id(detail::canonical_geometry_numbers(out.str()));
}

// Normalize the typed evidence as well as the OCCT text used by its digest.
void canonicalize_support_evidence(SelectionEvidence& evidence) {
    const auto positive_zero = [](double value) { return value == 0.0 ? 0.0 : value; };
    const auto vector = [&](Vec3& value) {
        value = {positive_zero(value.x), positive_zero(value.y), positive_zero(value.z)};
    };
    vector(evidence.origin);
    vector(evidence.direction);
    if (evidence.x_direction) vector(*evidence.x_direction);
    if (evidence.parameter_start) evidence.parameter_start = positive_zero(*evidence.parameter_start);
    if (evidence.parameter_end) evidence.parameter_end = positive_zero(*evidence.parameter_end);
}

SelectionEvidence face_evidence(const TopoDS_Face& face, ShapeFacts* facts = nullptr) {
    if (facts) {
        facts->check();
        const auto known = facts->faces.find(face);
        if (known != facts->faces.end()) {
            if (facts->stats) ++facts->stats->face_evidence_reused;
            return known->second;
        }
        if (facts->stats) ++facts->stats->face_evidence_computed;
    }
    SelectionEvidence evidence;
    evidence.geometry_type = std::to_string(classify_surface(face));
    BRepAdaptor_Surface surface(face);
    if (surface.GetType() == GeomAbs_Plane) {
        evidence.geometry_type = "PLANE";
        evidence.origin = to_vec3(surface.Plane().Location());
        const auto direction = oriented_plane_normal(face, surface.Plane());
        evidence.direction = {direction.X(), direction.Y(), direction.Z()};
    } else if (surface.GetType() == GeomAbs_Cylinder) {
        evidence.geometry_type = "CYLINDER";
        evidence.origin = to_vec3(surface.Cylinder().Location());
        const auto direction = surface.Cylinder().Axis().Direction();
        evidence.direction = {direction.X(), direction.Y(), direction.Z()};
        evidence.radius_mm = surface.Cylinder().Radius();
    } else if (surface.GetType() == GeomAbs_Sphere) {
        evidence.geometry_type = "SPHERE";
        evidence.origin = to_vec3(surface.Sphere().Location());
        evidence.radius_mm = surface.Sphere().Radius();
    } else if (surface.GetType() == GeomAbs_Cone) {
        const auto cone = surface.Cone();
        evidence.geometry_type = "CONE";
        evidence.origin = to_vec3(cone.Apex());
        const auto direction = cone.Axis().Direction();
        evidence.direction = {direction.X(), direction.Y(), direction.Z()};
        evidence.half_angle_radians = std::abs(cone.SemiAngle());
        evidence.cone_leaf = cone.SemiAngle() >= 0 ? 1 : -1;
    }
    if (surface.GetType() == GeomAbs_Plane || surface.GetType() == GeomAbs_Cylinder ||
        surface.GetType() == GeomAbs_Sphere || surface.GetType() == GeomAbs_Cone)
        evidence.material_side = analytic_material_side(face, surface);
    canonicalize_support_evidence(evidence);
    std::ostringstream canonical;
    canonical.precision(17);
    canonical << boundary_evidence_digest(face) << '|' << evidence.geometry_type << '|'
              << evidence.origin.x << ',' << evidence.origin.y << ',' << evidence.origin.z << '|'
              << evidence.direction.x << ',' << evidence.direction.y << ',' << evidence.direction.z;
    if (evidence.radius_mm) canonical << "|radius_mm=" << *evidence.radius_mm;
    if (evidence.half_angle_radians) canonical << "|half_angle_rad=" << *evidence.half_angle_radians;
    if (evidence.cone_leaf) canonical << "|cone_leaf=" << *evidence.cone_leaf;
    if (evidence.material_side) canonical << "|material_side=" << *evidence.material_side;
    evidence.evidence_digest = make_geometry_id(canonical.str());
    if (facts) facts->faces.emplace(face, evidence);
    return evidence;
}

std::string curve_geometry_type(const TopoDS_Edge& edge) {
    if (analytic_line(edge))
        return "LINE";
    switch (BRepAdaptor_Curve(edge).GetType()) {
        case GeomAbs_Line:
            return "LINE";
        case GeomAbs_Circle:
            return "CIRCLE";
        case GeomAbs_Ellipse:
            return "ELLIPSE";
        case GeomAbs_BSplineCurve:
            return "BSPLINE";
        case GeomAbs_BezierCurve:
            return "BEZIER";
        case GeomAbs_Hyperbola:
            return "HYPERBOLA";
        case GeomAbs_Parabola:
            return "PARABOLA";
        case GeomAbs_OffsetCurve:
            return "OFFSET";
        default:
            return "OTHER_CURVE";
    }
}

SelectionEvidence edge_evidence(const TopoDS_Edge& edge) {
    SelectionEvidence evidence;
    evidence.geometry_type = curve_geometry_type(edge);
    BRepAdaptor_Curve curve(edge);
    if (std::isfinite(curve.FirstParameter()))
        evidence.parameter_start = curve.FirstParameter();
    if (std::isfinite(curve.LastParameter()))
        evidence.parameter_end = curve.LastParameter();
    if (const auto line = analytic_line(edge)) {
        evidence.origin = to_vec3(line->Location());
        const auto direction = line->Direction();
        evidence.direction = {direction.X(), direction.Y(), direction.Z()};
        // Projection consumes line distances, never native spline parameters.
        evidence.parameter_start = gp_Vec(line->Location(), curve.Value(curve.FirstParameter()))
                                       .Dot(gp_Vec(direction));
        evidence.parameter_end = gp_Vec(line->Location(), curve.Value(curve.LastParameter()))
                                     .Dot(gp_Vec(direction));
    } else if (curve.GetType() == GeomAbs_Circle) {
        evidence.origin = to_vec3(curve.Circle().Location());
        const auto direction = curve.Circle().Axis().Direction();
        evidence.direction = {direction.X(), direction.Y(), direction.Z()};
        evidence.radius_mm = curve.Circle().Radius();
        const auto x = curve.Circle().XAxis().Direction();
        evidence.x_direction = Vec3{x.X(), x.Y(), x.Z()};
    } else if (curve.GetType() == GeomAbs_Ellipse) {
        const auto ellipse = curve.Ellipse();
        evidence.origin = to_vec3(ellipse.Location());
        const auto direction = ellipse.Axis().Direction();
        evidence.direction = {direction.X(), direction.Y(), direction.Z()};
        evidence.radius_mm = ellipse.MajorRadius();
        evidence.minor_radius_mm = ellipse.MinorRadius();
        const auto x = ellipse.XAxis().Direction();
        evidence.x_direction = Vec3{x.X(), x.Y(), x.Z()};
    }
    canonicalize_support_evidence(evidence);
    std::ostringstream canonical;
    canonical.precision(17);
    canonical << boundary_evidence_digest(edge) << '|' << evidence.geometry_type << '|' << evidence.origin.x << ',' << evidence.origin.y
              << ',' << evidence.origin.z << '|' << evidence.direction.x << ','
              << evidence.direction.y << ',' << evidence.direction.z << '|'
              << evidence.parameter_start.value_or(curve.FirstParameter()) << ','
              << evidence.parameter_end.value_or(curve.LastParameter());
    if (evidence.radius_mm) canonical << "|radius_mm=" << *evidence.radius_mm;
    if (evidence.minor_radius_mm) canonical << "|minor_radius_mm=" << *evidence.minor_radius_mm;
    if (evidence.x_direction) canonical << "|x_direction=" << evidence.x_direction->x << ',' << evidence.x_direction->y << ',' << evidence.x_direction->z;
    evidence.evidence_digest = make_geometry_id(canonical.str());
    return evidence;
}

SelectionEvidence vertex_evidence(const TopoDS_Vertex& vertex) {
    SelectionEvidence evidence;
    evidence.geometry_type = "POINT";
    evidence.origin = to_vec3(BRep_Tool::Pnt(vertex));
    canonicalize_support_evidence(evidence);
    std::ostringstream canonical;
    canonical.precision(17);
    canonical << evidence.geometry_type << '|' << evidence.origin.x << ','
              << evidence.origin.y << ',' << evidence.origin.z;
    evidence.evidence_digest = make_geometry_id(canonical.str());
    return evidence;
}

PersistentTopologyType persistent_topology_type(const TopoDS_Shape& shape) {
    switch (shape.ShapeType()) {
        case TopAbs_FACE:
            return PersistentTopologyType::face;
        case TopAbs_EDGE:
            return PersistentTopologyType::edge;
        case TopAbs_VERTEX:
            return PersistentTopologyType::vertex;
        default:
            return PersistentTopologyType::unspecified;
    }
}

SelectionEvidence topology_evidence(const TopoDS_Shape& shape, ShapeFacts* facts = nullptr) {
    switch (shape.ShapeType()) {
        case TopAbs_FACE:
            return face_evidence(TopoDS::Face(shape), facts);
        case TopAbs_EDGE:
            return edge_evidence(TopoDS::Edge(shape));
        case TopAbs_VERTEX:
            return vertex_evidence(TopoDS::Vertex(shape));
        default:
            throw std::runtime_error("TOPOLOGY_HISTORY_UNSUPPORTED_SHAPE_TYPE");
    }
}

void append_semantic_role(SelectionEvidence& evidence, const SemanticTopologyRef& ref,
                          const PersistentTopologyType type) {
    if (type == PersistentTopologyType::edge) {
        if (ref.output_slot.rfind("START_BOUNDARY_FROM_PROFILE_EDGE/", 0) == 0)
            evidence.endpoint_role = "START_CAP_BOUNDARY";
        else if (ref.output_slot.rfind("END_BOUNDARY_FROM_PROFILE_EDGE/", 0) == 0)
            evidence.endpoint_role = "END_CAP_BOUNDARY";
        else if (ref.output_slot.rfind("VERTICAL_FROM_PROFILE_ENDPOINTS/", 0) == 0)
            evidence.endpoint_role = "VERTICAL_GENERATED_EDGE";
        else
            evidence.endpoint_role = "DERIVED_EDGE";
    } else if (type == PersistentTopologyType::vertex) {
        if (ref.output_slot.rfind("START_VERTEX_FROM_PROFILE_ENDPOINTS/", 0) == 0)
            evidence.endpoint_role = "START_CAP_VERTEX";
        else if (ref.output_slot.rfind("END_VERTEX_FROM_PROFILE_ENDPOINTS/", 0) == 0)
            evidence.endpoint_role = "END_CAP_VERTEX";
        else
            evidence.endpoint_role = "DERIVED_VERTEX";
    }
    if (!evidence.endpoint_role.empty())
        evidence.evidence_digest =
            make_geometry_id(evidence.evidence_digest + "|role=" + evidence.endpoint_role);
}

SelectionEvidence named_evidence(const TopoDS_Shape& shape, const SemanticTopologyRef& ref,
                                 PersistentTopologyType type, ShapeFacts& facts) {
    facts.check();
    const auto found=facts.named.find(shape);
    if(found!=facts.named.end()&&found->second.ref==ref_key(ref)) {
        if(type==PersistentTopologyType::face&&facts.stats)++facts.stats->face_evidence_reused;
        return found->second.value->without_adjacency();
    }
    auto evidence=topology_evidence(shape,&facts);append_semantic_role(evidence,ref,type);return evidence;
}

bool topology_adjacent(const TopoDS_Shape& left, const TopoDS_Shape& right) {
    if (left.ShapeType() == TopAbs_FACE && right.ShapeType() == TopAbs_FACE) {
        TopTools_IndexedMapOfShape edges;
        TopExp::MapShapes(left, TopAbs_EDGE, edges);
        for (TopExp_Explorer edge(right, TopAbs_EDGE); edge.More(); edge.Next())
            if (edges.Contains(edge.Current()))
                return true;
        return false;
    }
    if (left.ShapeType() == TopAbs_EDGE && right.ShapeType() == TopAbs_EDGE) {
        TopTools_IndexedMapOfShape vertices;
        TopExp::MapShapes(left, TopAbs_VERTEX, vertices);
        for (TopExp_Explorer vertex(right, TopAbs_VERTEX); vertex.More(); vertex.Next())
            if (vertices.Contains(vertex.Current()))
                return true;
        return false;
    }
    const TopoDS_Shape* owner = &left;
    const TopoDS_Shape* member = &right;
    if (static_cast<int>(owner->ShapeType()) > static_cast<int>(member->ShapeType()))
        std::swap(owner, member);
    TopTools_IndexedMapOfShape members;
    TopExp::MapShapes(*owner, member->ShapeType(), members);
    return members.Contains(*member);
}

// Inputs contain every unique Face/Edge/Vertex once. Index containment and
// shared boundaries; work follows the actual incidences, not every shape pair.
std::vector<std::vector<std::size_t>> indexed_adjacency(const std::vector<NamedShape>& named) {
    TopTools_IndexedMapOfShape index;
    for (const auto& item : named) index.Add(item.shape);
    std::vector<std::vector<std::size_t>> adjacent(named.size()), faceOwners(named.size()), edgeOwners(named.size());
    const auto connect = [&](std::size_t a, std::size_t b) {
        if (a == b) return;
        adjacent[a].push_back(b);
        adjacent[b].push_back(a);
    };
    for (std::size_t owner = 0; owner < named.size(); ++owner) {
        const auto type = named[owner].shape.ShapeType();
        for (const auto memberType : {TopAbs_EDGE, TopAbs_VERTEX}) {
            if (type >= memberType) continue;
            TopTools_IndexedMapOfShape members;
            TopExp::MapShapes(named[owner].shape, memberType, members);
            for (int item = 1; item <= members.Extent(); ++item) {
                const int located = index.FindIndex(members(item));
                if (located == 0) continue;
                const auto member = static_cast<std::size_t>(located - 1);
                connect(owner, member);
                if (type == TopAbs_FACE && memberType == TopAbs_EDGE) faceOwners[member].push_back(owner);
                if (type == TopAbs_EDGE && memberType == TopAbs_VERTEX) edgeOwners[member].push_back(owner);
            }
        }
    }
    for (const auto* owners : {&faceOwners, &edgeOwners}) {
        for (const auto& shared : *owners)
            for (std::size_t a = 0; a < shared.size(); ++a)
                for (std::size_t b = a + 1; b < shared.size(); ++b) connect(shared[a], shared[b]);
    }
    for (auto& neighbors : adjacent) {
        std::sort(neighbors.begin(), neighbors.end());
        neighbors.erase(std::unique(neighbors.begin(), neighbors.end()), neighbors.end());
    }
    return adjacent;
}

bool topology_contains(const TopoDS_Shape& owner, const TopoDS_Shape& member) {
    if (owner.ShapeType() == member.ShapeType())
        return owner.IsSame(member);
    TopTools_IndexedMapOfShape members;
    TopExp::MapShapes(owner, member.ShapeType(), members);
    return members.Contains(member);
}

std::string derived_topology_name(const TopAbs_ShapeEnum type) {
    switch (type) {
        case TopAbs_FACE:
            return "FACE";
        case TopAbs_EDGE:
            return "EDGE";
        case TopAbs_VERTEX:
            return "VERTEX";
        default:
            throw std::runtime_error("TOPOLOGY_HISTORY_UNSUPPORTED_DERIVED_TYPE");
    }
}

std::vector<TopologyLineage> complete_boolean_topology_naming(
    const TopoDS_Shape& result, std::vector<NamedShape>& named,
    const std::string& feature_id) {
    std::vector<TopologyLineage> derived;
    TopTools_IndexedMapOfShape covered_shapes;
    for (const auto& entry : named) covered_shapes.Add(entry.shape);
    for (const auto type : {TopAbs_FACE, TopAbs_EDGE, TopAbs_VERTEX}) {
        TopTools_IndexedMapOfShape final_shapes;
        TopExp::MapShapes(result, type, final_shapes);
        std::optional<detail::NamedBoundaryIndex> boundary;
        struct Pending {
            TopoDS_Shape shape;
            std::vector<SemanticTopologyRef> sources;
            SelectionEvidence evidence;
        };
        std::unordered_map<std::string, std::vector<Pending>> groups;
        for (int index = 1; index <= final_shapes.Extent(); ++index) {
            const auto& shape = final_shapes.FindKey(index);
            const bool covered = covered_shapes.Contains(shape);
            if (covered)
                continue;
            if (!boundary) boundary.emplace(named, type);
            std::vector<SemanticTopologyRef> sources;
            boundary->visit(shape, [&](std::size_t i) { sources.push_back(named[i].ref); });
            if (sources.empty()) {
                for (const auto& entry : named)
                    if (topology_adjacent(shape, entry.shape)) sources.push_back(entry.ref);
            }
            sort_refs(sources);
            sources.erase(std::unique(sources.begin(), sources.end(), same_ref), sources.end());
            if (sources.empty())
                throw std::runtime_error("TOPOLOGY_HISTORY_DERIVED_SOURCE_MISSING:" +
                                         derived_topology_name(type));
            std::ostringstream signature;
            signature << derived_topology_name(type);
            for (const auto& source : sources)
                signature << '\0' << ref_key(source);
            groups[signature.str()].push_back({shape, std::move(sources),
                                               topology_evidence(shape)});
        }
        for (auto& [signature, pending] : groups) {
            if (feature_id.empty())
                throw std::runtime_error("TOPOLOGY_HISTORY_DERIVED_FEATURE_ID_MISSING");
            std::sort(pending.begin(), pending.end(), [](const auto& left, const auto& right) {
                return left.evidence.evidence_digest < right.evidence.evidence_digest;
            });
            for (std::size_t index = 1; index < pending.size(); ++index)
                if (pending[index - 1].evidence.evidence_digest ==
                    pending[index].evidence.evidence_digest)
                    throw std::runtime_error("TOPOLOGY_HISTORY_DERIVED_AMBIGUOUS:" +
                                             derived_topology_name(type));
            const auto signature_digest = make_geometry_id(signature).substr(7, 16);
            for (std::size_t index = 0; index < pending.size(); ++index) {
                std::vector<std::string> source_ids;
                for (const auto& source : pending[index].sources) {
                    source_ids.push_back(source.feature_id + "/" + source.output_slot);
                    source_ids.insert(source_ids.end(), source.source_ids.begin(),
                                      source.source_ids.end());
                }
                std::sort(source_ids.begin(), source_ids.end());
                source_ids.erase(std::unique(source_ids.begin(), source_ids.end()),
                                 source_ids.end());
                SemanticTopologyRef output{
                    feature_id,
                    "DERIVED_" + derived_topology_name(type) + "_FROM_ADJACENCY/" +
                        signature_digest + "/" + std::to_string(index + 1),
                    std::move(source_ids)};
                named.push_back({output, pending[index].shape});
                derived.push_back({pending[index].sources, output,
                                   TopologyLineageKind::generated, pending[index].evidence});
            }
        }
    }
    return derived;
}

std::string topology_policy_digest() {
    return std::string(topology_naming_policy_digest);
}

std::string topology_history_digest(const TopologyHistory& history) {
    return detail::topology_history_digest(history);
}

// Correspondence operates on copies. Candidate order is domain-ID order, never
// OCCT traversal order. Saved/manual choices are singleton candidate sets.
std::vector<ProfileCurveSpec> loft_curves(const LoftSectionSpec& section) {
    auto curves = section.region.outer.curves;
    if (section.reversed) {
        std::reverse(curves.begin(), curves.end());
        for (auto& curve : curves)
            curve.reversed = !curve.reversed;
    }
    if (!section.seam_entity_id.empty()) {
        const auto seam = std::find_if(curves.begin(), curves.end(), [&](const auto& c) {
            return c.entity_id == section.seam_entity_id;
        });
        if (seam == curves.end())
            throw std::invalid_argument("LOFT_CORRESPONDENCE_LOST:SECTION_SEAM_MISSING");
        std::rotate(curves.begin(), seam, curves.end());
    }
    return curves;
}
ProfileFrame loft_frame(const LoftSectionSpec& section) {
    ProfilePadSpec plane;
    plane.plane_origin = section.origin;
    plane.plane_normal = section.normal;
    plane.plane_u_direction = section.u_direction;
    return profile_frame(plane);
}
bool loft_circle(const LoftSectionSpec& section) {
    const auto& c = section.region.outer.curves;
    return c.size() == 1 && c.front().kind == "CIRCLE";
}
std::size_t loft_boundary_count(const std::vector<LoftSectionSpec>& sections) {
    if (sections.size() < 2 || sections.size() > 32)
        throw std::invalid_argument("INVALID_LOFT_SECTION_COUNT");
    std::size_t count = 0, profiles = 0;
    for (std::size_t i = 0; i < sections.size(); ++i) {
        const auto& s = sections[i];
        if (!s.point_id.empty()) {
            if (i != 0 && i + 1 != sections.size())
                throw std::invalid_argument("LOFT_POINT_MUST_BE_ENDPOINT");
            if (!std::isfinite(s.point.x) || !std::isfinite(s.point.y) || !std::isfinite(s.point.z))
                throw std::invalid_argument("INVALID_LOFT_POINT");
            continue;
        }
        if (!std::isfinite(s.seam_angle))
            throw std::invalid_argument("INVALID_LOFT_SEAM_ANGLE");
        ++profiles;
        const auto n = s.region.outer.curves.size();
        if (!n)
            throw std::invalid_argument("LOFT_REQUIRES_SINGLE_CLOSED_SECTION");
        if (n > 64)
            throw std::invalid_argument("LOFT_CORRESPONDENCE_RESOURCE_LIMIT");
        if (!loft_circle(s)) {
            if (count && count != n)
                throw std::invalid_argument("UNSUPPORTED_UNLIKE_LOFT_SECTIONS");
            count = n;
        }
    }
    if (!profiles)
        throw std::invalid_argument("LOFT_REQUIRES_PROFILE_SECTION");
    return count ? count : 1;
}
// Circles are partitioned analytically at the accepted phase. These arcs share
// their real source edge and a stable boundary anchor from the polygon section.
std::vector<TopoDS_Edge> loft_edges(const LoftSectionSpec& section, std::size_t count) {
    const auto frame = loft_frame(section);
    const auto curves = loft_curves(section);
    std::vector<TopoDS_Edge> result;
    if (loft_circle(section)) {
        const auto& c = curves.front();
        Handle(Geom_Circle) circle = new Geom_Circle(profile_axes(frame, c.center), c.radius);
        const double direction = c.reversed ? -1 : 1;
        for (std::size_t i = 0; i < count; ++i) {
            const double a = section.seam_angle + direction * 2 * M_PI * i / count;
            const double b = section.seam_angle + direction * 2 * M_PI * (i + 1) / count;
            TopoDS_Edge edge = BRepBuilderAPI_MakeEdge(circle, std::min(a, b), std::max(a, b));
            if (direction < 0)
                edge.Reverse();
            result.push_back(edge);
        }
    } else {
        for (const auto& c : curves)
            result.push_back(make_profile_edge(c, frame));
    }
    return result;
}
gp_Pnt loft_section_center(const LoftSectionSpec& section) {
    BRepBuilderAPI_MakeWire wire;
    for (const auto& edge : loft_edges(section, loft_circle(section) ? 1 : section.region.outer.curves.size()))
        wire.Add(edge);
    if (!wire.IsDone())
        throw std::invalid_argument("INVALID_LOFT_WIRE");
    GProp_GProps properties;
    BRepGProp::LinearProperties(wire.Wire(), properties);
    return properties.CentreOfMass();
}
gp_Quaternion loft_transport(const LoftSectionSpec& a, const LoftSectionSpec& b) {
    auto na = loft_frame(a).normal, nb = loft_frame(b).normal;
    // Support normals are unoriented. Orient them consistently along the actual
    // section-to-section displacement, rather than choosing an arbitrary quarter
    // turn for perpendicular supports. Sketch origins need not be profile centers.
    const gp_Vec travel(loft_section_center(a), loft_section_center(b));
    const double pa = travel.Dot(gp_Vec(na)), pb = travel.Dot(gp_Vec(nb));
    const double tolerance = std::max(Precision::Confusion(), travel.Magnitude() * 1e-8);
    if (std::abs(pa) > tolerance && std::abs(pb) > tolerance) {
        if (pa * pb < 0)
            nb.Reverse();
    } else if (na.Dot(nb) < -1e-10) {
        nb.Reverse();
    }
    return gp_Quaternion(na.XYZ(), nb.XYZ());
}
struct LoftCandidate {
    LoftSectionSpec section;
    std::vector<gp_Vec> samples;
};
LoftCandidate loft_candidate(LoftSectionSpec section, std::size_t count) {
    // A manual direction can arrive before a seam pick. Freeze its actual first
    // source edge as well, so reopening never depends on profile traversal order.
    if (section.seam_entity_id.empty())
        section.seam_entity_id = loft_curves(section).front().entity_id;
    LoftCandidate candidate{std::move(section), {}};
    const auto edges = loft_edges(candidate.section, count);
    gp_XYZ center(0, 0, 0);
    std::vector<gp_Pnt> samples;
    for (const auto& edge : edges) {
        BRepAdaptor_Curve curve(edge);
        for (int k = 0; k < 4; ++k) {
            double t = k / 4.0;
            if (edge.Orientation() == TopAbs_REVERSED)
                t = 1 - t;
            const auto p =
                curve.Value(curve.FirstParameter() * (1 - t) + curve.LastParameter() * t);
            samples.push_back(p);
            center += p.XYZ();
        }
    }
    center /= static_cast<double>(samples.size());
    double scale = 0;
    for (const auto& p : samples)
        scale += (p.XYZ() - center).SquareModulus();
    scale = std::sqrt(scale / samples.size());
    if (scale <= Precision::Confusion())
        throw std::invalid_argument("DEGENERATE_LOFT_SECTION");
    for (const auto& p : samples)
        candidate.samples.emplace_back((p.XYZ() - center) / scale);
    return candidate;
}
std::vector<LoftSectionSpec> resolve_loft_sections(const std::vector<LoftSectionSpec>& input) {
    const auto count = loft_boundary_count(input);
    std::vector<LoftSectionSpec> result = input;
    std::vector<std::size_t> indices;
    std::vector<std::vector<LoftCandidate>> candidates;
    for (std::size_t i = 0; i < input.size(); ++i) {
        auto section = input[i];
        if (!section.point_id.empty())
            continue;
        loft_curves(section);  // Validate every saved edge, including single-edge circles.
        indices.push_back(i);
        std::vector<LoftCandidate> choices;
        if (section.correspondence_resolved ||
            (!section.seam_entity_id.empty() && !loft_circle(section)) || section.reversed ||
            section.seam_angle != 0) {
            choices.push_back(loft_candidate(section, count));
        } else if (loft_circle(section)) {
            // Include exact projected polygon vertices, not only an angular grid.
            std::vector<double> phases{0};
            const auto frame = loft_frame(section);
            for (const auto& other : input) {
                if (!other.point_id.empty())
                    continue;
                const auto rotation = loft_transport(other, section);
                if (loft_circle(other)) {
                    const auto f = loft_frame(other);
                    const auto v = rotation * (gp_Vec(f.u_direction) * std::cos(other.seam_angle) +
                                               gp_Vec(f.v_direction) * std::sin(other.seam_angle));
                    phases.push_back(std::atan2(v.Dot(gp_Vec(frame.v_direction)),
                                                v.Dot(gp_Vec(frame.u_direction))));
                    continue;
                }
                const auto sample = loft_candidate(other, count);
                for (std::size_t k = 0; k < sample.samples.size(); k += 4) {
                    const auto v = rotation * sample.samples[k].XYZ();
                    phases.push_back(
                        std::atan2(v.Dot(frame.v_direction.XYZ()), v.Dot(frame.u_direction.XYZ())));
                }
            }
            for (int k = 1; k < 16; ++k)
                phases.push_back(2 * M_PI * k / 16);
            std::sort(phases.begin(), phases.end());
            phases.erase(std::unique(phases.begin(), phases.end(),
                                     [](double a, double b) { return std::abs(a - b) < 1e-10; }),
                         phases.end());
            if (phases.size() * count * 8 > 65536)
                throw std::invalid_argument("LOFT_CORRESPONDENCE_RESOURCE_LIMIT");
            for (bool reverse : {false, true})
                for (double phase : phases) {
                    section.reversed = reverse;
                    section.seam_angle = phase;
                    section.seam_entity_id = section.region.outer.curves.front().entity_id;
                    choices.push_back(loft_candidate(section, count));
                }
        } else {
            std::vector<std::string> ids;
            for (const auto& c : section.region.outer.curves)
                ids.push_back(c.entity_id);
            std::sort(ids.begin(), ids.end());
            for (bool reverse : {false, true})
                for (const auto& id : ids) {
                    section.reversed = reverse;
                    section.seam_entity_id = id;
                    choices.push_back(loft_candidate(section, count));
                }
        }
        candidates.push_back(std::move(choices));
    }
    // Global shortest path across all section candidate sets. Rotation transports
    // the comparison vectors only; the actual section frames never change.
    std::vector<std::vector<double>> cost(candidates.size());
    std::vector<std::vector<std::size_t>> parent(candidates.size());
    std::size_t comparisonBudget = 0;
    for (std::size_t i = 1; i < candidates.size(); ++i)
        comparisonBudget += candidates[i].size() * candidates[i - 1].size() * count * 4;
    if (comparisonBudget > 100000000)
        throw std::invalid_argument("LOFT_CORRESPONDENCE_RESOURCE_LIMIT");
    for (std::size_t i = 0; i < candidates.size(); ++i) {
        cost[i].assign(candidates[i].size(), std::numeric_limits<double>::infinity());
        parent[i].resize(candidates[i].size());
        if (!i) {
            std::fill(cost[i].begin(), cost[i].end(), 0);
            continue;
        }
        const auto rotation = loft_transport(input[indices[i - 1]], input[indices[i]]);
        for (std::size_t b = 0; b < candidates[i].size(); ++b)
            for (std::size_t a = 0; a < candidates[i - 1].size(); ++a) {
                double transition = 0;
                const auto& av = candidates[i - 1][a].samples;
                const auto& bv = candidates[i][b].samples;
                for (std::size_t k = 0; k < av.size(); ++k)
                    transition += (rotation * av[k].XYZ() - bv[k].XYZ()).SquareMagnitude();
                const double value = cost[i - 1][a] + transition / av.size();
                if (value + 1e-12 < cost[i][b]) {
                    cost[i][b] = value;
                    parent[i][b] = a;
                }
            }
    }
    auto selected = static_cast<std::size_t>(
        std::min_element(cost.back().begin(), cost.back().end()) - cost.back().begin());
    for (std::size_t i = candidates.size(); i-- > 0;) {
        result[indices[i]] = candidates[i][selected].section;
        result[indices[i]].correspondence_resolved = true;
        selected = parent[i][selected];
    }
    return result;
}

std::vector<NamedShape> frozen_loft_supports(const ProfilePadSpec& spec, bool with_edges = false) {
    std::vector<NamedShape> out;
    if(spec.tools.size()>32)throw std::invalid_argument("LOFT_SUPPORT_BUDGET");
    for(const auto& source:spec.tools) {
        if(source.geometry_id!=make_geometry_id(source.brep.data(),source.brep.size()))throw std::invalid_argument("LOFT_SUPPORT_SNAPSHOT_MISMATCH");
        std::string bytes(source.brep.begin(),source.brep.end());std::istringstream stream(bytes,std::ios::binary);BRep_Builder builder;TopoDS_Shape shape;BRepTools::Read(shape,stream,builder);
        if(stream.bad()||shape.IsNull())throw std::invalid_argument("LOFT_SUPPORT_BREP_INVALID");validate_body_solid_set(shape);
        TopTools_IndexedMapOfShape faces,edges,vertices;TopExp::MapShapes(shape,TopAbs_FACE,faces);TopExp::MapShapes(shape,TopAbs_EDGE,edges);TopExp::MapShapes(shape,TopAbs_VERTEX,vertices);
        if(source.topology.size()!=static_cast<std::size_t>(faces.Extent()+edges.Extent()+vertices.Extent()))throw std::invalid_argument("LOFT_SUPPORT_NAMING_INCOMPLETE");
        std::set<std::pair<int,std::uint64_t>> locators;std::set<std::string> refs;
        for(const auto& item:source.topology){const auto count=item.type==TopologyType::FACE?faces.Extent():item.type==TopologyType::EDGE?edges.Extent():item.type==TopologyType::VERTEX?vertices.Extent():0;
            SemanticTopologyRef ref{item.feature_id,item.output_slot,item.source_ids};
            if(!item.local_id||item.local_id>static_cast<std::uint64_t>(count)||!locators.insert({static_cast<int>(item.type),item.local_id}).second||!refs.insert(ref_key(ref)).second)throw std::invalid_argument("LOFT_SUPPORT_NAMING_INVALID");
            if(item.type==TopologyType::FACE)out.push_back({ref,faces(static_cast<int>(item.local_id))});
            if(with_edges && item.type==TopologyType::EDGE)out.push_back({ref,edges(static_cast<int>(item.local_id))});
        }
    }
    return out;
}

ToolBuild finish_loft_shell(BRepBuilderAPI_Sewing& sewing, ToolBuild tool,
                            const ProfilePadSpec& spec) {
    sewing.Perform();
    const auto sewn = sewing.SewedShape();
    if (sewn.IsNull() || sewn.ShapeType() != TopAbs_SHELL)
        throw std::invalid_argument("LOFT_BOUNDARY_SEWING_FAILED");
    for (auto& n : tool.named) {
        if (sewing.IsModified(n.shape))
            n.shape = sewing.Modified(n.shape);
        else if (sewing.IsModifiedSubShape(n.shape))
            n.shape = sewing.ModifiedSubShape(n.shape);
    }
    BRepBuilderAPI_MakeSolid solid(TopoDS::Shell(sewn));
    if (!solid.IsDone())
        throw std::invalid_argument("LOFT_BOUNDARY_SOLID_FAILED");
    auto shape = solid.Solid();
    if (!BRepLib::OrientClosedSolid(shape))
        throw std::invalid_argument("LOFT_BOUNDARY_ORIENTATION_FAILED");
    tool.shape = shape;
    validate_body_solid_set(tool.shape);
    if (!BRepAlgoAPI_Check(tool.shape, Standard_True, Standard_True).IsValid())
        throw std::invalid_argument("LOFT_SELF_INTERFERENCE");
    auto closure = complete_boolean_topology_naming(tool.shape, tool.named, spec.feature_id);
    tool.generated.insert(tool.generated.end(), closure.begin(), closure.end());
    return tool;
}

// A station is the unique intersection with the bounded rail. Store the
// directed outgoing sketch edge at each station, never its vertex ordinal.
struct LoftRails {
    std::vector<std::vector<std::string>> anchors;
    std::vector<std::vector<TopoDS_Edge>> sections, rails;
    std::map<std::size_t, SemanticTopologyRef> sources;
};
LoftRails directed_loft_rails(const std::vector<LoftSectionSpec>& sections,
                              const std::vector<LoftGuide>& guides, bool require_anchors,
                              const PartRuntimeOptions* runtime) {
    const auto n = loft_boundary_count(sections);
    if (guides.empty() || guides.size() > 16 || guides.size() > n)
        throw std::invalid_argument("LOFT_GUIDE_BUDGET");
    LoftRails out;
    out.anchors.resize(sections.size());
    out.rails.resize(sections.size() - 1, std::vector<TopoDS_Edge>(n));
    for (const auto& section : sections) {
        if (!section.point_id.empty() || loft_circle(section))
            throw std::invalid_argument("LOFT_GUIDE_POLYGON_REQUIRED");
        out.sections.push_back(loft_edges(section, n));
        for (const auto& edge : out.sections.back())
            if (BRepAdaptor_Curve(edge).GetType() != GeomAbs_Line)
                throw std::invalid_argument("LOFT_GUIDE_POLYGON_REQUIRED");
    }
    auto vertex = [&](size_t i, size_t j) {
        return BRep_Tool::Pnt(TopExp::FirstVertex(out.sections[i][j], Standard_True));
    };
    for (const auto& guide : guides) {
        if (!guide.curve || ((require_anchors || !guide.anchors.empty()) &&
                             guide.anchors.size() != sections.size()))
            throw std::invalid_argument("LOFT_GUIDE_ANCHOR_LOST");
        const auto source = detail::read_geometry_input(*guide.curve);
        const auto edge = detail::geometry_features::single_edge(source);
        double a, b;
        auto curve = BRep_Tool::Curve(edge, a, b);
        if (curve.IsNull() || BRep_Tool::IsClosed(edge))
            throw std::invalid_argument("LOFT_GUIDE_OPEN_REQUIRED");
        Handle(Geom_TrimmedCurve) bounded = new Geom_TrimmedCurve(curve, a, b);
        size_t column = n;
        double previous = 0;
        int sign = 0;
        for (size_t i = 0; i < sections.size(); ++i) {
            if (runtime && runtime->cancelled && runtime->cancelled())
                throw std::runtime_error("EVALUATION_CANCELLED");
            const auto frame = loft_frame(sections[i]);
            GeomAPI_IntCS hit(bounded, new Geom_Plane(frame.origin, frame.normal));
            if (!hit.IsDone() || hit.NbPoints() != 1 || hit.NbSegments() != 0)
                throw std::invalid_argument("LOFT_GUIDE_INTERSECTION_AMBIGUOUS");
            double u, v, t;
            hit.Parameters(1, u, v, t);
            const auto p = hit.Point(1);
            std::size_t match = n;
            for (std::size_t j = 0; j < n; ++j)
                if (vertex(i, j).Distance(p) <= Precision::Confusion()) {
                    if (match != n)
                        throw std::invalid_argument("LOFT_GUIDE_INTERSECTION_AMBIGUOUS");
                    match = j;
                }
            if (match == n)
                throw std::invalid_argument("LOFT_GUIDE_VERTEX_MISSING");
            const auto c = loft_curves(sections[i])[match];
            const auto anchor = make_geometry_id(
                ref_key({sections[i].sketch_id, c.entity_id, {c.reversed ? "END" : "START"}}));
            if (!guide.anchors.empty() && guide.anchors[i] != anchor)
                throw std::invalid_argument("LOFT_GUIDE_ANCHOR_LOST");
            out.anchors[i].push_back(anchor);
            if (i == 0) {
                column = match;
                if (!out.sources.emplace(column, detail::geometry_features::named(source, edge).ref)
                         .second)
                    throw std::invalid_argument("LOFT_GUIDE_DUPLICATE");
            } else {
                if (match != column)
                    throw std::invalid_argument("LOFT_GUIDE_CORRESPONDENCE_CONFLICT");
                if (i == 1)
                    sign = t > previous ? 1 : -1;
                if (sign * (t - previous) <= Precision::PConfusion())
                    throw std::invalid_argument("LOFT_GUIDE_ORDER");
                Handle(Geom_TrimmedCurve) span =
                    new Geom_TrimmedCurve(bounded, std::min(t, previous), std::max(t, previous));
                if (sign < 0)
                    span->Reverse();
                out.rails[i - 1][match] = BRepBuilderAPI_MakeEdge(span).Edge();
            }
            previous = t;
        }
    }
    for (size_t i = 0; i < out.rails.size(); ++i)
        for (size_t j = 0; j < n; ++j)
            if (out.rails[i][j].IsNull())
                out.rails[i][j] = BRepBuilderAPI_MakeEdge(vertex(i, j), vertex(i + 1, j)).Edge();
    return out;
}

ToolBuild guided_loft(const ProfilePadSpec& spec, const std::vector<LoftSectionSpec>& sections,
                      const PartRuntimeOptions* runtime) {
    if (spec.ruled || !spec.loft_start.condition.empty() || !spec.loft_end.condition.empty())
        throw std::invalid_argument("LOFT_GUIDE_END_CONFLICT");
    const auto data = directed_loft_rails(sections, spec.loft_guides, true, runtime);
    ToolBuild tool;
    tool.feature_id = spec.feature_id;
    BRepBuilderAPI_Sewing sewing(Precision::Confusion());
    for (const auto i : {std::size_t(0), sections.size() - 1}) {
        BRepBuilderAPI_MakeWire wire;
        for (const auto& edge : data.sections[i])
            wire.Add(edge);
        const auto frame = loft_frame(sections[i]);
        const auto cap =
            BRepBuilderAPI_MakeFace(gp_Pln(frame.origin, frame.normal), wire.Wire()).Face();
        sewing.Add(cap);
        append_generated(
            tool,
            {sections[i].sketch_id,
             "PROFILE_REGION/" + sections[i].region.id,
             {sections[i].region.id}},
            {spec.feature_id, i == 0 ? "LOFT_START_CAP" : "LOFT_END_CAP", {sections[i].sketch_id}},
            cap);
    }
    for (size_t i = 0; i < data.rails.size(); ++i) {
        const auto& rails = data.rails[i];
        const auto first = loft_curves(sections[i]), last = loft_curves(sections[i + 1]);
        for (size_t j = 0; j < rails.size(); ++j) {
            if (runtime && runtime->cancelled && runtime->cancelled())
                throw std::runtime_error("EVALUATION_CANCELLED");
            const size_t next = (j + 1) % rails.size();
            const auto side = BRepFill::Face(rails[j], rails[next]);
            sewing.Add(side);
            std::vector<SemanticTopologyRef> sources{
                {sections[i].sketch_id, "PROFILE_EDGE/" + first[j].entity_id, {first[j].entity_id}},
                {sections[i + 1].sketch_id,
                 "PROFILE_EDGE/" + last[j].entity_id,
                 {last[j].entity_id}}};
            for (const auto column : {j, next})
                if (data.sources.count(column))
                    sources.push_back(data.sources.at(column));
            std::vector<std::string> ids;
            for (const auto& source : sources)
                ids.push_back(ref_key(source));
            SemanticTopologyRef ref{
                spec.feature_id,
                "LOFT_GUIDED_SIDE/" + detail::geometry_features::signature(sources), ids};
            tool.named.push_back({ref, side});
            tool.generated.push_back({sources, ref, TopologyLineageKind::generated, {}});
        }
    }
    return finish_loft_shell(sewing, std::move(tool), spec);
}

ToolBuild make_constrained_loft(const ProfilePadSpec& spec,const std::vector<LoftSectionSpec>& sections,const PartRuntimeOptions* runtime) {
    const auto count=loft_boundary_count(sections);
    if(spec.ruled||std::any_of(sections.begin(),sections.end(),[](const auto& s){return !s.point_id.empty();}))throw std::invalid_argument("LOFT_BOUNDARY_REQUIRES_PROFILE_SECTIONS");
    const auto supports=frozen_loft_supports(spec);
    std::vector<std::vector<TopoDS_Edge>> edges;std::vector<TopoDS_Face> caps;std::vector<double> params{0};std::vector<gp_Vec> directions;
    for(std::size_t i=0;i<sections.size();++i){
        auto boundary=loft_edges(sections[i],count);BRepBuilderAPI_MakeWire wire;
        for(const auto& edge:boundary){wire.Add(edge);if(!wire.IsDone())throw std::invalid_argument("LOFT_BOUNDARY_WIRE_INVALID");}
        const auto frame=loft_frame(sections[i]);BRepBuilderAPI_MakeFace face(gp_Pln(gp_Ax3(frame.origin,frame.normal,frame.u_direction)),wire.Wire(),true);face.Build();if(!face.IsDone())throw std::invalid_argument("LOFT_BOUNDARY_PROFILE_INVALID");
        caps.push_back(face.Face());edges.push_back(std::move(boundary));
        if(i){const double d=loft_section_center(sections[i-1]).Distance(loft_section_center(sections[i]));if(d<1e-7)throw std::invalid_argument("LOFT_BOUNDARY_SECTION_SPACING");params.push_back(params.back()+d);}
    }
    for(std::size_t i=0;i<sections.size();++i){
        const auto& condition=i==0?spec.loft_start:i+1==sections.size()?spec.loft_end:LoftBoundarySpec{};
        gp_Vec travel(loft_section_center(sections[i?i-1:0]),loft_section_center(sections[std::min(i+1,sections.size()-1)]));
        gp_Vec direction(loft_frame(sections[i]).normal);
        const gp_Vec supplied(condition.direction.x,condition.direction.y,condition.direction.z);
        if(supplied.Magnitude()>1e-9)direction=supplied;
        else if(condition.condition=="DIRECTION")throw std::invalid_argument("LOFT_DIRECTION_REQUIRED");
        direction.Normalize();if(supplied.Magnitude()<=1e-9&&direction.Dot(travel)<0)direction.Reverse();if(condition.reversed)direction.Reverse();
        if(std::abs(direction.Dot(gp_Vec(loft_frame(sections[i]).normal)))<1e-6)throw std::invalid_argument("LOFT_BOUNDARY_DIRECTION_TANGENT_TO_SECTION");
        if(!condition.condition.empty()&&(condition.magnitude<.01||condition.magnitude>10||!std::isfinite(condition.magnitude)))throw std::invalid_argument("LOFT_BOUNDARY_MAGNITUDE_INVALID");
        direction*=condition.condition.empty()?1:condition.magnitude;directions.push_back(direction);
        if(condition.condition=="G1"||condition.condition=="G2") {
            if(condition.supports.empty()||condition.supports.size()>128)throw std::invalid_argument("LOFT_CONTINUITY_SUPPORT_REQUIRED");
            std::vector<TopoDS_Face> selected;
            for(const auto& ref:condition.supports){std::vector<TopoDS_Face> found;for(const auto& n:supports)if(same_ref(n.ref,{ref.feature_id,ref.output_slot,ref.source_ids}))found.push_back(TopoDS::Face(n.shape));if(found.size()!=1)throw std::invalid_argument("LOFT_SUPPORT_UNRESOLVED");
                BRepAdaptor_Surface surface(found[0]);const gp_Dir d(direction);bool compatible=false;
                if(surface.GetType()==GeomAbs_Plane)compatible=std::abs(surface.Plane().Axis().Direction().Dot(d))<1e-9;
                if(surface.GetType()==GeomAbs_Cylinder)compatible=gp_Vec(surface.Cylinder().Axis().Direction()).Crossed(gp_Vec(d)).Magnitude()<=topology_angular_tolerance_radians;
                if(surface.GetType()==GeomAbs_SurfaceOfExtrusion)compatible=gp_Vec(surface.Direction()).Crossed(gp_Vec(d)).Magnitude()<=topology_angular_tolerance_radians;
                if(!compatible)throw std::invalid_argument("LOFT_SUPPORT_REQUIRES_PARALLEL_ANALYTIC_EXTRUSION");selected.push_back(found[0]);
            }
            for(const auto& edge:edges[i]){GProp_GProps p;BRepGProp::LinearProperties(edge,p);bool covered=false;double best=0;
                for(const auto& face:selected){BRepAlgoAPI_Common common(edge,face);common.Build();if(!common.IsDone())continue;GProp_GProps overlap;BRepGProp::LinearProperties(common.Shape(),overlap);best=std::max(best,overlap.Mass());if(std::abs(p.Mass()-overlap.Mass())<=1e-7){covered=true;break;}}
                if(!covered)throw std::invalid_argument("LOFT_SUPPORT_DOES_NOT_COVER_PROFILE_BOUNDARY: "+sections[i].sketch_id+" length="+std::to_string(p.Mass())+" common="+std::to_string(best));
            }
        } else if(!condition.condition.empty()&&condition.condition!="NORMAL"&&condition.condition!="DIRECTION")throw std::invalid_argument("LOFT_BOUNDARY_CONDITION_INVALID");
    }
    const int vd=spec.loft_start.condition=="G2"||spec.loft_end.condition=="G2"?5:3;
    BRepBuilderAPI_Sewing sewing(1e-7,Standard_True,Standard_True,Standard_True,Standard_False);
    ToolBuild tool;tool.feature_id=spec.feature_id;
    for(const auto i:{std::size_t(0),sections.size()-1}){sewing.Add(caps[i]);append_generated(tool,{sections[i].sketch_id,"PROFILE_REGION/"+sections[i].region.id,{sections[i].region.id}},{spec.feature_id,i==0?"LOFT_START_CAP":"LOFT_END_CAP",{sections[i].sketch_id}},caps[i]);}
    std::size_t control_budget=0;
    for(std::size_t j=0;j<count;++j){
        std::vector<Handle(Geom_BSplineCurve)> curves;int degree=1;
        for(std::size_t i=0;i<sections.size();++i){double a,b;const auto source=BRep_Tool::Curve(edges[i][j],a,b);auto curve=GeomConvert::CurveToBSplineCurve(new Geom_TrimmedCurve(source,a,b));if(edges[i][j].Orientation()==TopAbs_REVERSED)curve->Reverse();
            if(curve->IsPeriodic())curve->SetNotPeriodic();curve->Segment(curve->FirstParameter(),curve->LastParameter());auto knots=curve->Knots();BSplCLib::Reparametrize(0,1,knots);curve->SetKnots(knots);degree=std::max(degree,curve->Degree());curves.push_back(curve);}
        std::map<double,int> common;
        for(auto& c:curves){c->IncreaseDegree(degree);for(int k=1;k<=c->NbKnots();++k)common[c->Knot(k)]=std::max(common[c->Knot(k)],c->Multiplicity(k));}
        if(common.size()>1024)throw std::invalid_argument("LOFT_BOUNDARY_CONTROL_BUDGET");
        TColStd_Array1OfReal uk(1,common.size());TColStd_Array1OfInteger um(1,common.size());int ki=1;for(const auto& [k,m]:common){uk(ki)=k;um(ki++)=m;}
        for(auto& c:curves)c->InsertKnots(uk,um,0,Standard_False);
        const int nu=curves.front()->NbPoles();for(const auto& c:curves)if(c->NbPoles()!=nu)throw std::invalid_argument("LOFT_BOUNDARY_BASIS_MISMATCH");
        control_budget+=nu*(vd+1)*(sections.size()-1);if(control_budget>65536)throw std::invalid_argument("LOFT_BOUNDARY_CONTROL_BUDGET");
        for(std::size_t span=0;span+1<sections.size();++span){
            if(runtime&&runtime->cancelled&&runtime->cancelled())throw std::runtime_error("EVALUATION_CANCELLED");
            const double h=params[span+1]-params[span];TColgp_Array2OfPnt poles(1,nu,1,vd+1);TColStd_Array2OfReal weights(1,nu,1,vd+1);
            for(int u=1;u<=nu;++u){const auto p=curves[span]->Pole(u),q=curves[span+1]->Pole(u);const auto a=directions[span].Multiplied(h/vd),b=directions[span+1].Multiplied(h/vd);
                for(int v=1;v<=vd+1;++v){const bool start=v<=((vd+1)/2);const double offset=start?v-1:vd+1-v;const auto base=start?p:q;const auto delta=(start?a:-b).Multiplied(offset);poles(u,v)=base.Translated(delta);weights(u,v)=start?curves[span]->Weight(u):curves[span+1]->Weight(u);}
            }
            TColStd_Array1OfReal vk(1,2);vk(1)=params[span];vk(2)=params[span+1];TColStd_Array1OfInteger vm(1,2);vm.Init(vd+1);
            Handle(Geom_BSplineSurface) surface=new Geom_BSplineSurface(poles,weights,uk,vk,um,vm,degree,vd,Standard_False,Standard_False);
            // Equality of every homogeneous U-basis coefficient proves the
            // complete boundary jet, rather than finitely sampled normals.
            for(const auto end:{false,true}){const int row=end?vd+1:1,step=end?-1:1;const auto d=directions[end?span+1:span];
                for(int u=1;u<=nu;++u){const double w0=surface->Weight(u,row),w1=surface->Weight(u,row+step);const auto p0=surface->Pole(u,row),p1=surface->Pole(u,row+step);
                    const gp_Vec derivative=gp_Vec(p0,p1).Multiplied((end?-1:1)*vd/h);if(std::abs(w0-w1)>1e-12||derivative.Subtracted(d).Magnitude()>1e-8)throw std::invalid_argument("LOFT_BOUNDARY_FIRST_JET_FAILED");
                    if(vd==5){const auto p2=surface->Pole(u,row+2*step);const auto second=gp_Vec(p0,p1).Subtracted(gp_Vec(p1,p2));if(std::abs(w0-surface->Weight(u,row+2*step))>1e-12||second.Magnitude()>1e-8)throw std::invalid_argument("LOFT_BOUNDARY_SECOND_JET_FAILED");}
                }
            }
            BRepBuilderAPI_MakeFace face(surface,1e-7);if(!face.IsDone())throw std::invalid_argument("LOFT_BOUNDARY_SURFACE_FAILED");sewing.Add(face.Face());
            const auto& ca=loft_curves(sections[span]);const auto& cb=loft_curves(sections[span+1]);const auto ida=ca[loft_circle(sections[span])?0:j].entity_id,idb=cb[loft_circle(sections[span+1])?0:j].entity_id;
            const std::vector<std::string> ids{sections[span].sketch_id,ida,sections[span+1].sketch_id,idb};std::string key;for(const auto& id:ids)key+=id+"|";
            SemanticTopologyRef ref{spec.feature_id,"LOFT_BOUNDARY_SIDE/"+make_geometry_id(key).substr(7),ids};
            tool.named.push_back({ref,face.Face()});std::vector<SemanticTopologyRef> inputs{{sections[span].sketch_id,"PROFILE_EDGE/"+ida,{ida}},{sections[span+1].sketch_id,"PROFILE_EDGE/"+idb,{idb}}};
            if(span==0)for(const auto& r:spec.loft_start.supports)inputs.push_back({r.feature_id,r.output_slot,r.source_ids});if(span+2==sections.size())for(const auto& r:spec.loft_end.supports)inputs.push_back({r.feature_id,r.output_slot,r.source_ids});
            tool.generated.push_back({inputs,ref,TopologyLineageKind::generated,{}});
        }
    }
    return finish_loft_shell(sewing,std::move(tool),spec);

}

ToolBuild make_loft_envelope(const ProfilePadSpec& spec,const PartRuntimeOptions* runtime) {
    const auto sections = resolve_loft_sections(spec.sections);
    if(!spec.loft_guides.empty())return guided_loft(spec,sections,runtime);
    if(!spec.loft_start.condition.empty()||!spec.loft_end.condition.empty())return make_constrained_loft(spec,sections,runtime);
    const auto count = loft_boundary_count(sections);
    BRepOffsetAPI_ThruSections algorithm(Standard_True, spec.ruled, 1e-7);
    algorithm.CheckCompatibility(Standard_False);
    // All wires/vertices below are newly constructed and privately owned. OCCT
    // may share their topology, but cannot mutate an upstream BREP or sketch.
    algorithm.SetMutableInput(Standard_True);
    std::vector<std::string> partitions;
    for (const auto& s : sections)
        if (s.point_id.empty() && !loft_circle(s)) {
            for (const auto& c : loft_curves(s))
                partitions.push_back(s.sketch_id + "/" + c.entity_id);
            break;
        }
    struct Boundary {
        SemanticTopologyRef source;
        TopoDS_Edge edge;
        std::string partition;
    };
    std::vector<Boundary> edges;
    std::vector<TopoDS_Vertex> tips(sections.size());
    for (std::size_t i = 0; i < sections.size(); ++i) {
        const auto& section = sections[i];
        if (!section.point_id.empty()) {
            tips[i] = BRepBuilderAPI_MakeVertex(
                gp_Pnt(section.point.x, section.point.y, section.point.z));
            algorithm.AddVertex(tips[i]);
            continue;
        }
        const auto curves = loft_curves(section);
        const auto boundary = loft_edges(section, count);
        BRepBuilderAPI_MakeWire wire;
        for (std::size_t j = 0; j < boundary.size(); ++j) {
            wire.Add(boundary[j]);
            if (!wire.IsDone())
                throw std::invalid_argument("INVALID_LOFT_WIRE");
            const auto& curve = curves[loft_circle(section) ? 0 : j];
            edges.push_back({{section.sketch_id,
                              "PROFILE_EDGE/" + curve.entity_id,
                              {section.region.id, curve.entity_id}},
                             wire.Edge(),
                             loft_circle(section) && count > 1 ? partitions[j] : ""});
        }
        if (!wire.Wire().Closed())
            throw std::invalid_argument("OPEN_LOFT_SECTION");
        algorithm.AddWire(wire.Wire());
    }
    algorithm.Build();
    if (!algorithm.IsDone())
        throw std::runtime_error(
            "LOFT_ALGORITHM_FAILED:CHECK_CORRESPONDENCE_OR_ADD_INTERMEDIATE_SECTION");
    ToolBuild tool;
    tool.feature_id = spec.feature_id;
    tool.shape = algorithm.Shape();
    try {
        validate_body_solid_set(tool.shape);
    } catch (const std::exception& e) {
        throw std::runtime_error(std::string("LOFT_INVALID_SOLID:") + e.what() +
                                 ":ADD_INTERMEDIATE_SECTION");
    }
    BRepAlgoAPI_Check check(tool.shape, Standard_False, Standard_True);
    if (!check.IsValid())
        throw std::runtime_error(
            "LOFT_SELF_INTERFERENCE:CHECK_CORRESPONDENCE_OR_ADD_INTERMEDIATE_SECTION");
    for (const auto i : {std::size_t(0), sections.size() - 1}) {
        const auto& s = sections[i];
        const std::string end = i == 0 ? "START" : "END";
        if (!s.point_id.empty()) {
            append_generated(
                tool, {s.sketch_id, "PROFILE_POINT/" + s.point_id, {s.point_id}},
                {spec.feature_id, "LOFT_" + end + "_VERTEX", {s.sketch_id, s.point_id}}, tips[i]);
        } else {
            append_generated(tool, {s.sketch_id, "PROFILE_REGION/" + s.region.id, {s.region.id}},
                             {spec.feature_id, "LOFT_" + end + "_CAP", {s.sketch_id}},
                             i == 0 ? algorithm.FirstShape() : algorithm.LastShape());
        }
    }
    for (const auto& boundary : edges) {
        const auto generated = algorithm.Generated(boundary.edge);
        for (TopTools_ListIteratorOfListOfShape it(generated); it.More(); it.Next()) {
            if (it.Value().ShapeType() != TopAbs_FACE)
                continue;
            const auto& source = boundary.source;
            const auto key = make_geometry_id(ref_key(source) + "/" + boundary.partition).substr(7);
            append_generated(
                tool, source,
                {spec.feature_id, "LOFT_SIDE/" + key, {source.feature_id, source.output_slot}},
                it.Value());
        }
    }
    auto closure = complete_boolean_topology_naming(tool.shape, tool.named, spec.feature_id);
    tool.generated.insert(tool.generated.end(), closure.begin(), closure.end());
    return tool;
}

// A profile partition can leave several faces on a continuous side even
// when no Boolean is needed (first feature / new Body). User-authored splits
// are handled separately and are never simplified by the split operation.
BodyOperationResult unify_faces(const TopoDS_Shape& input, const std::vector<NamedShape>& named,
                                const std::string& feature_id, ShapeFacts* facts,
                                bool automatic, const std::vector<TopoDS_Shape>& selected = {}) {
    if (facts) facts->check();
    TopTools_IndexedMapOfShape before;
    TopExp::MapShapes(input, TopAbs_FACE, before);
    ShapeUpgrade_UnifySameDomain unify(input, Standard_True, Standard_True, Standard_False);
    unify.SetSafeInputMode(Standard_True);
    unify.SetLinearTolerance(Precision::Confusion());
    unify.SetAngularTolerance(Precision::Angular());
    if (!selected.empty()) {
        // Only internal edges of the explicit selection may disappear. Keep
        // unrelated collinear edge chains and their vertex references intact.
        TopTools_MapOfShape allowed, affected_vertices;
        for (const auto& face : selected) allowed.Add(face);
        TopTools_IndexedDataMapOfShapeListOfShape adjacency;
        TopExp::MapShapesAndAncestors(input, TopAbs_EDGE, TopAbs_FACE, adjacency);
        for (int i = 1; i <= adjacency.Extent(); ++i) {
            const auto& faces = adjacency(i);
            const auto& edge = adjacency.FindKey(i);
            if (faces.Extent() != 2 || faces.First().IsSame(faces.Last()) ||
                !allowed.Contains(faces.First()) || !allowed.Contains(faces.Last())) {
                unify.KeepShape(edge);
                continue;
            }
            for (TopExp_Explorer it(edge, TopAbs_VERTEX); it.More(); it.Next())
                affected_vertices.Add(it.Current());
        }
        for (TopExp_Explorer it(input, TopAbs_VERTEX); it.More(); it.Next())
            if (!affected_vertices.Contains(it.Current())) unify.KeepShape(it.Current());
    }
    unify.Build();
    if (facts) facts->check();
    const auto result = unify.Shape();
    TopTools_IndexedMapOfShape after;
    TopExp::MapShapes(result, TopAbs_FACE, after);
    if (after.Extent() >= before.Extent()) {
        if (!automatic) throw std::invalid_argument("MERGE_FACES_NO_CHANGE");
        validate_body_solid_set(input, facts);
        return {input, named, {}, {}, {}, true};
    }
    const auto history = unify.History();
    if (!selected.empty()) {
        TopoDS_Shape merged;
        for (const auto& face : selected) {
            const auto& images = history->Modified(face);
            if (images.Extent() != 1 || !after.Contains(images.First()) ||
                (!merged.IsNull() && !merged.IsSame(images.First())))
                throw std::invalid_argument("MERGE_FACES_NOT_ONE_DOMAIN");
            merged = images.First();
        }
        if (before.Extent() - after.Extent() != static_cast<int>(selected.size()) - 1)
            throw std::invalid_argument("MERGE_FACES_SCOPE_CHANGED");
    }
    validate_body_solid_set(result, facts);
    if (solid_count(input) != solid_count(result))
        throw std::invalid_argument("MERGE_FACES_MATERIAL_CHANGED");
    GProp_GProps old_mass, new_mass;
    BRepGProp::VolumeProperties(input, old_mass, 1e-10);
    BRepGProp::VolumeProperties(result, new_mass, 1e-10);
    if (!std::isfinite(old_mass.Mass()) || !std::isfinite(new_mass.Mass()) ||
        std::abs(old_mass.Mass() - new_mass.Mass()) > 1e-8 * std::max(1.0, std::abs(old_mass.Mass())))
        throw std::invalid_argument("MERGE_FACES_MATERIAL_CHANGED");
    auto mapped = map_named_history(named, history, result);
    auto derived = complete_boolean_topology_naming(result, mapped, feature_id);
    return {result, std::move(mapped), std::move(derived), {}, {}, true};
}

BodyOperationResult apply_body_operation(const TopoDS_Shape& input,
                                         const std::vector<NamedShape>& input_named,
                                         const ToolBuild& tool,
                                         const std::string& requested_operation, bool diagnose_loft = false,
                                         ShapeFacts* facts = nullptr) {
    const std::string operation = requested_operation.empty() ? "ADD" : requested_operation;
    if (input.IsNull()) {
        if (operation == "REMOVE" || operation == "INTERSECT")
            throw std::invalid_argument(operation + " requires an input body");
        validate_body_solid_set(tool.shape, facts);
        return {tool.shape, tool.named, {}, {}, {}, true};
    }
    if (operation == "NEW_BODY")
        throw std::invalid_argument(
            "NEW_BODY requires an empty target body");
    TopoDS_Shape result;
    std::vector<NamedShape> mapped;
    std::vector<NamedShape> sources = input_named;
    sources.insert(sources.end(), tool.named.begin(), tool.named.end());
    auto* timings = facts ? facts->stats : nullptr;
    const auto elapsed = [](auto start) {
        return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count();
    };
    const auto build_boolean = [&](auto& algorithm) {
        const auto start = std::chrono::steady_clock::now();
        algorithm.SetNonDestructive(Standard_True);
        if (facts && facts->allow_incremental_checks && facts->validated.count(input) &&
            detail::reuse_boolean_orientation(input, tool.shape))
            algorithm.SetCheckInverted(Standard_False);
        TopTools_ListOfShape arguments, tools;
        arguments.Append(input);
        tools.Append(tool.shape);
        const Handle(Message_ProgressIndicator) progress = new PartProgress(facts ? facts->cancelled : std::function<bool()>{});
        algorithm.SetArguments(arguments);
        algorithm.SetTools(tools);
        algorithm.Build(progress->Start());
        if (timings) timings->boolean_build_ms += elapsed(start);
        if (facts) facts->check();
    };
    // Reuse the Boolean's own partition to ask whether a three-dimensional
    // material region exists. No mass integration or whole-body subtraction.
    const auto changed_material = [&](const auto& algorithm, bool addition) {
        const auto start = std::chrono::steady_clock::now();
        if (facts) facts->check();
        if (facts && facts->allow_incremental_checks && facts->validated.count(input) &&
            detail::proves_material_change(input, tool.shape, result, addition, facts->cancelled)) {
            if (timings) timings->material_witness_ms += elapsed(start);
            return true;
        }
        const Handle(Message_ProgressIndicator) progress=new PartProgress(facts?facts->cancelled:std::function<bool()>{});
        TopTools_ListOfShape arguments, tools;
        arguments.Append(addition ? tool.shape : input);
        tools.Append(addition ? input : tool.shape);
        TopoDS_Shape changed;
        if (addition) {
            BRepAlgoAPI_Cut delta(*algorithm.DSFiller());
            delta.SetNonDestructive(Standard_True);delta.SetArguments(arguments);delta.SetTools(tools);delta.Build(progress->Start());
            if(!delta.IsDone()||delta.HasErrors())throw std::runtime_error("MATERIAL_CHANGE_BOOLEAN_FAILED");
            changed=delta.Shape();
        } else {
            BRepAlgoAPI_Common delta(*algorithm.DSFiller());
            delta.SetNonDestructive(Standard_True);delta.SetArguments(arguments);delta.SetTools(tools);delta.Build(progress->Start());
            if(!delta.IsDone()||delta.HasErrors())throw std::runtime_error("MATERIAL_CHANGE_BOOLEAN_FAILED");
            changed=delta.Shape();
        }
        const bool present = has_material(changed,facts);
        if (timings) timings->material_witness_ms += elapsed(start);
        return present;
    };
    const auto failed = [&](const char* diagnostic) {
        if (diagnose_loft) {
            BRepAlgoAPI_Check target(input, Standard_False, Standard_True);
            if (!target.IsValid()) throw std::runtime_error("LOFT_BOOLEAN_INVALID_TARGET");
            throw std::runtime_error("LOFT_BOOLEAN_ALGORITHM_FAILED:" + operation + ":" + diagnostic);
        }
        throw std::runtime_error(diagnostic);
    };
    if (operation == "ADD") {
        BRepAlgoAPI_Fuse algorithm;
        build_boolean(algorithm);
        if (!algorithm.IsDone())
            failed("body fuse failed");
        result = algorithm.Shape();
        mapped = map_named_shapes(sources, algorithm, result);
        if (!changed_material(algorithm,true))
            throw std::invalid_argument("NO_MATERIAL_CHANGE: add does not change the target body");
    } else if (operation == "REMOVE") {
        BRepAlgoAPI_Cut algorithm;
        build_boolean(algorithm);
        if (!algorithm.IsDone())
            failed("body cut failed");
        result = algorithm.Shape();
        if (result.IsNull() || solid_count(result)==0)
            throw std::invalid_argument("EMPTY_RESULT: solid operation produced no material");
        mapped = map_named_shapes(sources, algorithm, result);
        if (!changed_material(algorithm,false))
            throw std::invalid_argument(
                "NO_MATERIAL_CHANGE: cut does not intersect the target body");
    } else if (operation == "INTERSECT") {
        BRepAlgoAPI_Common algorithm;
        build_boolean(algorithm);
        if (!algorithm.IsDone())
            failed("body common failed");
        result = algorithm.Shape();
        if (result.IsNull() || solid_count(result)==0)
            throw std::invalid_argument("EMPTY_RESULT: solid operation produced no material");
        mapped = map_named_shapes(sources, algorithm, result);
        const auto start = std::chrono::steady_clock::now();
        const bool changed = has_material_difference(input,result,facts);
        if (timings) timings->material_witness_ms += elapsed(start);
        if (!changed)
            throw std::invalid_argument(
                "NO_MATERIAL_CHANGE: intersection does not change the target body");
    } else {
        throw std::invalid_argument("unsupported body operation: " + operation);
    }
    if (result.IsNull() || solid_count(result) == 0)
        throw std::invalid_argument("EMPTY_RESULT: solid operation produced no material");
    // OCCT boolean builders deliberately preserve section edges.  That history is
    // useful while mapping generated topology, but it is not the canonical shape
    // of a Part Design Body: coplanar/cotangent pieces left by overlapping pads
    // would otherwise be exposed as several selectable faces.  Normalize the
    // completed operation before validation and content hashing.  This keeps the
    // B-Rep deterministic and makes a continuous planar skin one logical face.
    const auto unify_started = std::chrono::steady_clock::now();
    ShapeUpgrade_UnifySameDomain unifier(result, Standard_True, Standard_True, Standard_False);
    unifier.SetSafeInputMode(Standard_True);
    // A later material operation must respect deliberately partitioned faces.
    for (const auto& item : mapped)
        if (item.ref.output_slot.rfind("PLANE_SPLIT/", 0) == 0 && item.shape.ShapeType() == TopAbs_FACE)
            for (TopExp_Explorer it(item.shape, TopAbs_EDGE); it.More(); it.Next())
                unifier.KeepShape(it.Current());
    unifier.Build();
    mapped = map_named_history(mapped, unifier.History(), unifier.Shape());
    if (facts) {
        facts->check();
    }
    result = unifier.Shape();
    if (timings) timings->same_domain_ms += elapsed(unify_started);
    validate_body_solid_set(result, facts, input);
    auto derived = complete_boolean_topology_naming(result, mapped, tool.feature_id);
    std::vector<std::string> diagnostics;
    if (!derived.empty())
        diagnostics.push_back("TOPOLOGY_HISTORY_DERIVED_CLOSURE:" +
                              std::to_string(derived.size()));
    return {result, mapped, std::move(derived), std::move(diagnostics), {}, true};
}

bool loft_has_bore(const std::vector<LoftSectionSpec>& sections) {
    return std::any_of(sections.begin(), sections.end(),
                       [](const auto& s) { return s.bore.has_value() || !s.region.holes.empty(); });
}

std::vector<LoftSectionSpec> loft_bore_sections(std::vector<LoftSectionSpec> sections) {
    for (auto& section : sections) {
        if (!section.point_id.empty() || section.region.holes.size() != 1)
            throw std::invalid_argument("LOFT_BORE_CORRESPONDENCE_REQUIRED");
        const auto loop = section.region.holes.front();
        const auto choice = section.bore;
        if (choice && choice->loop_id != loop.id)
            throw std::invalid_argument("LOFT_CORRESPONDENCE_LOST:BORE_LOOP_MISSING");
        section.region = {loop.id, loop, {}};
        section.seam_entity_id = choice ? choice->seam_entity_id : "";
        section.reversed = choice && choice->reversed;
        section.seam_angle = choice ? choice->seam_angle : 0;
        section.correspondence_resolved = choice.has_value();
        section.bore.reset();
    }
    return sections;
}

ToolBuild cut_loft_passage(ToolBuild shell, ToolBuild bore, ShapeFacts* facts = nullptr) {
    if (has_material_difference(bore.shape, shell.shape, facts))
        throw std::invalid_argument("LOFT_BORE_BREAKS_WALL");

    // Inner and outer caps share the section plane. Only the exterior cap
    // supplies the persistent identity of the remaining annular material.
    bore.named.erase(std::remove_if(bore.named.begin(), bore.named.end(),
                                    [](const NamedShape& name) {
                                        return name.ref.output_slot == "LOFT_START_CAP" ||
                                               name.ref.output_slot == "LOFT_END_CAP";
                                    }),
                     bore.named.end());
    auto result = apply_body_operation(shell.shape, shell.named, bore, "REMOVE", true, facts);
    if (solid_count(result.shape) != 1)
        throw std::invalid_argument("LOFT_BORE_BREAKS_WALL");
    shell.shape = result.shape;
    shell.named = std::move(result.named);
    shell.generated.insert(shell.generated.end(), bore.generated.begin(), bore.generated.end());
    shell.generated.insert(shell.generated.end(), result.derived.begin(), result.derived.end());
    return shell;
}

// With one bore the loop correspondence is unique across all sections. Keep its
// sketch curves as the history sources when removing the inner envelope.
ToolBuild make_loft_tool(const ProfilePadSpec& spec, const PartRuntimeOptions* runtime = nullptr) {
    if (!loft_has_bore(spec.sections))
        return make_loft_envelope(spec, runtime);
    ProfilePadSpec inner = spec;
    inner.sections = loft_bore_sections(spec.sections);
    // End conditions refer to the exterior skin and its selected supports.
    inner.loft_guides.clear();
    inner.loft_start = {};
    inner.loft_end = {};
    auto shell = make_loft_envelope(spec, runtime);
    auto bore = make_loft_envelope(inner, runtime);
    ShapeFacts facts;
    if (runtime)
        facts.cancelled = runtime->cancelled;
    return cut_loft_passage(std::move(shell), std::move(bore), &facts);
}

ToolBuild named_geometry_tool(const GeometryFeatureSpec& definition,
                              const PartRuntimeOptions& runtime, const std::string& operation) {
    auto built = detail::build_geometry_feature(definition, runtime.cancelled, operation);
    ToolBuild result;
    result.shape = built.shape;
    result.feature_id = definition.feature_id;
    for (const auto& n : built.named) {
        result.named.push_back({n.ref, n.shape});
        result.generated.push_back({n.sources, n.ref, TopologyLineageKind::generated, {}});
    }
    return result;
}

ToolBuild build_geometry_body_tool(const ProfilePadSpec& spec, const PartRuntimeOptions& runtime,
                                   ShapeFacts& facts) {
    const auto& definition = *spec.geometry_generator;
    auto tool = named_geometry_tool(definition, runtime, spec.body_operation);
    const auto& sections = definition.surface.sections;
    if (spec.generator == "SECTION_SOLID" &&
        std::any_of(sections.begin(), sections.end(),
                    [](const auto& section) { return section.bore.has_value(); })) {
        auto passage = definition;
        passage.surface.guide.reset();
        if (passage.surface.frame_mode == "GUIDE_FRAME")
            passage.surface.frame_mode = "CORRECTED_FRENET";
        std::set<uint32_t> bound;
        for (auto& section : passage.surface.sections) {
            if (!section.bore || section.section_index >= passage.inputs.size() ||
                !bound.insert(section.section_index).second)
                throw std::invalid_argument("LOFT_BORE_CORRESPONDENCE_REQUIRED");
            passage.inputs[section.section_index] = std::move(*section.bore);
            section.bore.reset();
            section.closing_point.reset();
            section.couplings.clear();
        }
        if (bound.size() != passage.inputs.size())
            throw std::invalid_argument("LOFT_BORE_CORRESPONDENCE_REQUIRED");
        auto bore = named_geometry_tool(passage, runtime, spec.body_operation);
        tool = cut_loft_passage(std::move(tool), std::move(bore), &facts);
    }
    return tool;
}

bool material_range_start(const ProfilePadSpec& spec) {
    if (spec.generator=="HOLE")
        return spec.extent=="BLIND" && spec.body_operation=="REMOVE";
    return (spec.generator=="LINEAR_EXTRUDE" || spec.generator=="REVOLVE" || spec.generator=="LOFT" || spec.generator=="SWEEP") &&
        (spec.body_operation=="ADD" || spec.body_operation=="NEW_BODY" || spec.body_operation=="REMOVE") &&
        (spec.opposite_extent.empty() || spec.opposite_extent=="FINITE") && (spec.extent.empty() || spec.extent=="FINITE" || spec.extent=="SYMMETRIC" || spec.extent=="TWO_SIDED");
}

ToolBuild private_stage(const ToolBuild& source) {
    ToolBuild copy;
    copy.feature_id=source.feature_id;
    copy.topology_history_complete=source.topology_history_complete;
    if (!source.shape.IsNull()) {
        BRepBuilderAPI_Copy algorithm(source.shape,Standard_True,Standard_False);
        copy.shape=algorithm.Shape();
        copy.named=map_named_shapes(source.named,algorithm,copy.shape);
    }
    return copy;
}

ToolBuild material_range_tool(const ToolBuild& base, const ToolBuild& end,
                              const std::string& operation, const std::string& start_id) {
    if (!base.topology_history_complete || !end.topology_history_complete)
        throw std::invalid_argument("PATTERN_RANGE_HISTORY_INCOMPLETE");
    if ((operation!="ADD" && operation!="REMOVE") || (operation=="REMOVE" && base.shape.IsNull()))
        throw std::invalid_argument("PATTERN_RANGE_INVALID");
    auto b0=private_stage(base), b1=private_stage(end);
    ToolBuild tool;tool.feature_id=end.feature_id;tool.private_boolean=true;
    if (b0.shape.IsNull()) {
        tool.shape=b1.shape;tool.named=b1.named;
    } else {
        // Compare an actual spatial difference, never the two overall volumes.
        // REMOVE requires B1\B0 empty; ADD requires B0\B1 empty.
        TopTools_ListOfShape baseline,endpoint;baseline.Append(b0.shape);endpoint.Append(b1.shape);
        if (has_material_difference(operation=="REMOVE"?b1.shape:b0.shape,operation=="REMOVE"?b0.shape:b1.shape))
            throw std::invalid_argument(operation=="REMOVE"?"PATTERN_RANGE_ADDS_MATERIAL":"PATTERN_RANGE_REMOVES_BASELINE");
        BRepAlgoAPI_Cut cut;cut.SetNonDestructive(Standard_True);
        cut.SetArguments(operation=="REMOVE"?baseline:endpoint);
        cut.SetTools(operation=="REMOVE"?endpoint:baseline);cut.Build();
        if (!cut.IsDone() || cut.HasErrors())
            throw std::runtime_error("PATTERN_RANGE_EXTRACTION_FAILED");
        if (!has_material(cut.Shape()))
            throw std::invalid_argument("PATTERN_RANGE_EMPTY");
        validate_body_solid_set(cut.Shape());
        auto sources=b1.named;
        // Retain existing additive range roles. A removed cavity needs both
        // baseline skin and end-stage cavity walls, with their real cut history.
        if (operation=="REMOVE") sources.insert(sources.end(),b0.named.begin(),b0.named.end());
        tool.named=map_named_shapes(sources,cut,cut.Shape());tool.shape=cut.Shape();
    }
    validate_body_solid_set(tool.shape);
    tool.generated=complete_boolean_topology_naming(tool.shape,tool.named,start_id);
    return tool;
}

// CellsBuilder's public Take/Avoid API selects by operand membership. Expose
// only its existing exact-cell assembly machinery here, so two independent
// cells with identical operand membership can be retained separately. No new
// intersection pass or geometric classification is performed by assembly.
class BooleanCellsBuilder final : public BOPAlgo_CellsBuilder {
public:
    void assemble(const std::vector<TopoDS_Shape>& cells) {
        RemoveAllFromResult();myReport->Clear(Message_Warning);
        TopoDS_Compound result;BRep_Builder builder;builder.MakeCompound(result);
        TopTools_ListOfShape material;
        for(const auto& cell:cells){if(!myIndex.Contains(cell))throw std::invalid_argument("BOOLEAN_REGION_OUTSIDE_PARTITION");builder.Add(result,cell);material.Append(cell);myShapeMaterial.Bind(cell,1);}
        myShape=result;myMaterials.Bind(1,material);RemoveInternalBoundaries();PrepareHistory(Message_ProgressRange());
        if(HasErrors()||HasWarnings())throw std::runtime_error("BOOLEAN_REGION_ASSEMBLY_FAILED");
    }
};
// Independent volume cells are obtained BEFORE any result is assembled.
struct BooleanPartition {
    struct Cell { TopoDS_Shape shape; BooleanRegionRef ref; bool target{}, tool{}; };
    std::shared_ptr<BooleanCellsBuilder> builder;
    std::vector<Cell> cells;
    std::string digest;
    std::vector<NamedShape> target_names,tool_names;
    std::size_t bytes{};
};
std::string region_inputs_key(const TopoDS_Shape& target, const std::vector<NamedShape>& target_names,
                              const TopoDS_Shape& tool, const std::vector<NamedShape>& tool_names) {
    const auto shape_digest=[](const TopoDS_Shape& shape){std::ostringstream out;BRepTools::Write(shape,out,Standard_False,Standard_False,TopTools_FormatVersion_CURRENT);return make_geometry_id(out.str());};
    std::vector<std::string> keys;
    const auto append=[&](const std::string& role,const TopoDS_Shape& shape,const std::vector<NamedShape>& names){
        TopTools_IndexedMapOfShape members;TopExp::MapShapes(shape,members);
        for(const auto& n:names){const int locator=members.FindIndex(n.shape);if(!locator)throw std::invalid_argument("BOOLEAN_REGION_SOURCE_OUTSIDE_INPUT");
            // This locator only seals the naming-to-BREP binding in the cache
            // digest. It is never a region identity or a continuation rule.
            keys.push_back(role+ref_key(n.ref)+"/binding="+std::to_string(locator));}
    };
    append("T/",target,target_names);append("U/",tool,tool_names);
    std::sort(keys.begin(),keys.end());
    std::string raw="boolean-cells-v1/"+shape_digest(target)+shape_digest(tool);
    for(const auto& key:keys)raw+="\n"+key;
    return make_geometry_id(raw);
}
std::shared_ptr<BooleanPartition> partition_boolean(const TopoDS_Shape& target,
        const std::vector<NamedShape>& target_names,const TopoDS_Shape& tool,
        const std::vector<NamedShape>& tool_names,const std::string& digest) {
    auto p=std::make_shared<BooleanPartition>();p->digest=digest;p->target_names=target_names;p->tool_names=tool_names;
    p->builder=std::make_shared<BooleanCellsBuilder>();auto& b=*p->builder;
    TopTools_ListOfShape arguments;arguments.Append(target);arguments.Append(tool);
    b.SetArguments(arguments);b.SetNonDestructive(Standard_True);b.SetUseOBB(Standard_True);b.Perform();
    if(b.HasErrors())throw std::runtime_error("BOOLEAN_REGION_PARTITION_FAILED");
    const auto parts=b.GetAllParts();
    TopTools_IndexedMapOfShape target_cells,tool_cells;
    for(const auto& item:std::vector<std::pair<TopoDS_Shape,TopTools_IndexedMapOfShape*>>{{target,&target_cells},{tool,&tool_cells}}){
        b.RemoveAllFromResult();TopTools_ListOfShape take,avoid;take.Append(item.first);b.AddToResult(take,avoid);
        TopExp::MapShapes(b.Shape(),TopAbs_SOLID,*item.second);
    }
    b.AddAllToResult();
    // Tokens describe oriented source boundaries, not tessellation, enumeration,
    // volume, centroids or a sampled geometric fingerprint.
    const auto target_lineage=map_named_shapes(target_names,b,parts),tool_lineage=map_named_shapes(tool_names,b,parts);
    TopTools_IndexedMapOfShape solids;TopExp::MapShapes(parts,TopAbs_SOLID,solids);
    if(solids.Extent()>128)throw std::invalid_argument("BOOLEAN_REGION_LIMIT_EXCEEDED");
    for(int i=1;i<=solids.Extent();++i){
        BooleanPartition::Cell cell;cell.shape=solids(i);cell.target=target_cells.Contains(cell.shape);cell.tool=tool_cells.Contains(cell.shape);
        validate_body_solid_set(cell.shape);
        if(!cell.target&&!cell.tool)throw std::runtime_error("BOOLEAN_REGION_CLASSIFICATION_FAILED");
        for(TopExp_Explorer face(cell.shape,TopAbs_FACE);face.More();face.Next()){
            std::vector<std::string> origins;
            for(const auto& role:std::vector<std::pair<std::string,const std::vector<NamedShape>*>>{{"T/",&target_lineage},{"U/",&tool_lineage}})
                for(const auto& n:*role.second)if(n.shape.IsSame(face.Current()))origins.push_back(make_geometry_id(role.first+ref_key(n.ref)+"/"+std::to_string(face.Current().Orientation())));
            if(origins.empty())throw std::runtime_error("BOOLEAN_REGION_HISTORY_INCOMPLETE");
            std::sort(origins.begin(),origins.end());origins.erase(std::unique(origins.begin(),origins.end()),origins.end());
            cell.ref.boundary.insert(cell.ref.boundary.end(),origins.begin(),origins.end());
        }
        if(cell.ref.boundary.empty())throw std::runtime_error("BOOLEAN_REGION_HISTORY_INCOMPLETE");
        std::sort(cell.ref.boundary.begin(),cell.ref.boundary.end());
        std::ostringstream bytes;BRepTools::Write(cell.shape,bytes);const auto raw=bytes.str();
        cell.ref.input_digest=digest;cell.ref.cell_digest=make_geometry_id(raw);p->bytes+=raw.size()*16;
        p->cells.push_back(std::move(cell));
    }
    for(auto& c:p->cells)c.ref.boundary_unique=std::count_if(p->cells.begin(),p->cells.end(),[&](const auto& other){return other.ref.boundary==c.ref.boundary;})==1;
    return p;
}
bool eligible_boolean_region(const BooleanPartition::Cell& c,const std::string& operation){
    if(operation=="ADD")return c.target||c.tool;
    if(operation=="REMOVE")return c.target&&!c.tool;
    if(operation=="INTERSECT")return c.target&&c.tool;
    throw std::invalid_argument("INVALID_BOOLEAN_OPERATION");
}
BodyOperationResult assemble_boolean_regions(BooleanPartition& p,const TopoDS_Shape& /*input*/,
    const std::vector<NamedShape>& /*names*/,const ToolBuild& tool,const ProfilePadSpec& spec){
    if(spec.boolean_regions.empty())throw std::invalid_argument("BOOLEAN_REGION_SELECTION_EMPTY");
    std::vector<const BooleanPartition::Cell*> chosen;
    for(const auto& saved:spec.boolean_regions){
        std::vector<const BooleanPartition::Cell*> matches;
        for(const auto& c:p.cells)if(saved.boundary_unique&&c.ref.boundary_unique&&eligible_boolean_region(c,spec.body_operation)&&c.ref.boundary==saved.boundary)matches.push_back(&c);
        const bool ambiguous=matches.size()>1||!saved.boundary_unique||std::any_of(p.cells.begin(),p.cells.end(),[&](const auto& c){return !c.ref.boundary_unique&&c.ref.boundary==saved.boundary;});
        if(matches.size()!=1){
            matches.clear();
            for(const auto& c:p.cells)if(eligible_boolean_region(c,spec.body_operation)&&saved.input_digest==p.digest&&saved.cell_digest==c.ref.cell_digest)matches.push_back(&c);
        }
        if(matches.empty())throw std::invalid_argument(ambiguous?"BOOLEAN_REGION_AMBIGUOUS: reselect retained regions":"BOOLEAN_REGION_MISSING: reselect retained regions");
        if(matches.size()!=1)throw std::invalid_argument("BOOLEAN_REGION_AMBIGUOUS: reselect retained regions");
        if(std::find(chosen.begin(),chosen.end(),matches[0])!=chosen.end())throw std::invalid_argument("BOOLEAN_REGION_DUPLICATE");
        chosen.push_back(matches[0]);
    }
    std::sort(chosen.begin(),chosen.end(),[](const auto* a,const auto* b){
        if(a->ref.boundary!=b->ref.boundary)return a->ref.boundary<b->ref.boundary;
        return a->ref.cell_digest<b->ref.cell_digest;
    });
    // Fuse the chosen exact cells, including disconnected cells. This does not
    // repeat splitting the two operands. True history is composed at each step.
    // A content cache can own different TShapes from a reconstructed input.
    // Bind semantic names to the exact cached operand before querying history.
    auto sources=p.target_names;
    for(const auto& named:tool.named)for(const auto& original:tool.region_named)if(original.shape.IsSame(named.shape))
        for(const auto& cached:p.tool_names)if(same_ref(original.ref,cached.ref))sources.push_back({named.ref,cached.shape});
    auto& b=*p.builder;
    bool changes=false;std::vector<TopoDS_Shape> selected_shapes;
    for(const auto& cell:p.cells){const bool selected=std::find(chosen.begin(),chosen.end(),&cell)!=chosen.end();if(selected!=cell.target)changes=true;}
    if(!changes)throw std::invalid_argument("NO_MATERIAL_CHANGE: selected regions do not change target");
    for(const auto* cell:chosen)selected_shapes.push_back(cell->shape);
    b.assemble(selected_shapes);auto result=b.Shape();
    auto mapped=map_named_shapes(sources,b,result);
    ShapeUpgrade_UnifySameDomain unify(result,Standard_True,Standard_True,Standard_False);unify.SetSafeInputMode(Standard_True);unify.Build();
    mapped=map_named_history(mapped,unify.History(),unify.Shape());result=unify.Shape();validate_body_solid_set(result);
    auto derived=complete_boolean_topology_naming(result,mapped,tool.feature_id);
    std::vector<NamedShape> unchanged;
    for(const auto& original:p.target_names)for(const auto& final:mapped)
        if(same_ref(original.ref,final.ref)&&original.shape.IsSame(final.shape))unchanged.push_back(final);
    return {result,std::move(mapped),std::move(derived),{},std::move(unchanged)};
}

// Expose a composed OCCT history through the same modifier naming gate.
struct ComposedModifier {
    TopoDS_Shape shape;
    Handle(BRepTools_History) history;
    bool IsDone() const { return !shape.IsNull(); }
    const TopoDS_Shape& Shape() const { return shape; }
    const TopTools_ListOfShape& Modified(const TopoDS_Shape& source) { return history->Modified(source); }
    const TopTools_ListOfShape& Generated(const TopoDS_Shape& source) { return history->Generated(source); }
    bool IsDeleted(const TopoDS_Shape& source) { return history->IsRemoved(source); }
};

// Two orthogonal edge rounds separated by a planar bevel share one support
// face. Construct both constant-radius cylinders from the ORIGINAL supports,
// then trim their corner wedges against the body. This is the same mitered
// intersection as rounding the sharp corner and clipping it by the bevel; a
// small bevel can disappear without moving either cylinder or changing radius.
// Return an empty result outside this deliberately narrow analytic case.
ComposedModifier planar_bevel_corner_fillets(const TopoDS_Shape& input,
                                             const std::vector<TopoDS_Shape>& selected,
                                             double radius) {
    if (selected.size() != 2 || solid_count(input) != 1) return {};
    TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
    TopExp::MapShapesAndAncestors(input, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
    TopoDS_Shape shared;
    for (TopTools_ListIteratorOfListOfShape a(edgeFaces.FindFromKey(selected[0])); a.More(); a.Next())
        for (TopTools_ListIteratorOfListOfShape b(edgeFaces.FindFromKey(selected[1])); b.More(); b.Next())
            if (a.Value().IsSame(b.Value())) shared = a.Value();
    if (shared.IsNull()) return {};
    TopTools_IndexedMapOfShape endpoints[2];
    for (int i = 0; i < 2; ++i) TopExp::MapShapes(selected[i], TopAbs_VERTEX, endpoints[i]);
    for (int i = 1; i <= endpoints[0].Extent(); ++i)
        if (endpoints[1].Contains(endpoints[0](i))) return {};
    bool bridge = false;
    for (TopExp_Explorer edges(shared, TopAbs_EDGE); edges.More(); edges.Next()) {
        bool connects[2] = {false, false};
        for (TopExp_Explorer vertices(edges.Current(), TopAbs_VERTEX); vertices.More(); vertices.Next())
            for (int i = 0; i < 2; ++i) connects[i] |= endpoints[i].Contains(vertices.Current());
        if (connects[0] && connects[1]) bridge = true;
    }
    if (!bridge) return {};
    BRepAdaptor_Curve curves[2] = {BRepAdaptor_Curve(TopoDS::Edge(selected[0])),
                                 BRepAdaptor_Curve(TopoDS::Edge(selected[1]))};
    if (curves[0].GetType() != GeomAbs_Line || curves[1].GetType() != GeomAbs_Line ||
        std::abs(curves[0].Line().Direction().Dot(curves[1].Line().Direction())) > 1e-8) return {};
    TopTools_IndexedMapOfShape faces, vertices;
    TopExp::MapShapes(input, TopAbs_FACE, faces);
    TopExp::MapShapes(input, TopAbs_VERTEX, vertices);
    std::vector<gp_Dir> outward;
    for (int i = 1; i <= faces.Extent(); ++i) {
        BRepAdaptor_Surface surface(TopoDS::Face(faces(i)));
        if (surface.GetType() != GeomAbs_Plane) return {};
        const auto plane = surface.Plane();
        auto normal = oriented_plane_normal(TopoDS::Face(faces(i)), plane);
        double low = 0, high = 0;
        for (int v = 1; v <= vertices.Extent(); ++v) {
            const double distance = gp_Vec(plane.Location(), BRep_Tool::Pnt(TopoDS::Vertex(vertices(v)))).Dot(gp_Vec(normal));
            low = std::min(low, distance); high = std::max(high, distance);
        }
        if (low < -1e-7 && high > 1e-7) return {};
        if (high > 1e-7) normal.Reverse();
        outward.push_back(normal);
    }
    struct Support { gp_Pnt point; gp_Vec axis, first, second; double low, high; };
    std::vector<Support> supports;
    for (int i = 0; i < 2; ++i) {
        const auto& adjacent = edgeFaces.FindFromKey(selected[i]);
        if (adjacent.Extent() != 2) return {};
        const gp_Vec first(outward[faces.FindIndex(adjacent.First())-1]);
        const gp_Vec second(outward[faces.FindIndex(adjacent.Last())-1]);
        if (std::abs(first.Dot(second)) > 1e-8) return {};
        const auto point = curves[i].Line().Location();
        const gp_Vec axis(curves[i].Line().Direction());
        double low = 0, high = 0, firstDepth = 0, secondDepth = 0;
        for (int v = 1; v <= vertices.Extent(); ++v) {
            const gp_Vec delta(point, BRep_Tool::Pnt(TopoDS::Vertex(vertices(v))));
            low = std::min(low, delta.Dot(axis)); high = std::max(high, delta.Dot(axis));
            firstDepth = std::max(firstDepth, -delta.Dot(first));
            secondDepth = std::max(secondDepth, -delta.Dot(second));
        }
        if (radius >= std::min(firstDepth, secondDepth) - Precision::Confusion())
            throw std::invalid_argument("FILLET_RADIUS_EXCEEDS_SUPPORT");
        supports.push_back({point, axis, first, second, low-radius, high+radius});
    }
    ComposedModifier result{input, new BRepTools_History()};
    std::vector<TopoDS_Shape> cutters;
    for (int i = 0; i < 2; ++i) {
        const auto& support = supports[i];
        const auto corner = support.point.Translated(support.axis * support.low);
        const auto center = corner.Translated((support.first + support.second) * -radius);
        const auto travel = support.axis * (support.high-support.low);
        BRepBuilderAPI_MakePolygon polygon;
        polygon.Add(corner);
        polygon.Add(corner.Translated(support.first * -radius));
        polygon.Add(center);
        polygon.Add(corner.Translated(support.second * -radius));
        polygon.Close();
        const auto prism = BRepPrimAPI_MakePrism(BRepBuilderAPI_MakeFace(polygon.Wire()).Face(), travel).Shape();
        // Keep the periodic surface seam opposite the retained quarter arc.
        // A world-default X direction would split oblique rounds into extra
        // faces and expose an artificial edge in the viewport.
        const gp_Dir seam((support.first + support.second) * -1);
        BRepPrimAPI_MakeCylinder cylinder(gp_Ax2(center, gp_Dir(support.axis), seam), radius, travel.Magnitude());
        // Primitive construction is exact source evidence, followed by the
        // actual Boolean history; no nearest-face/edge recovery is involved.
        result.history->AddGenerated(selected[i], cylinder.Face());
        TopTools_ListOfShape objects, tools;
        objects.Append(prism); tools.Append(cylinder.Shape());
        BRepAlgoAPI_Cut wedge;
        wedge.SetArguments(objects); wedge.SetTools(tools);
        wedge.SetNonDestructive(Standard_True);
        wedge.Build();
        if (!wedge.IsDone()) throw std::runtime_error("FILLET_CORNER_TOOL_FAILED");
        TopTools_ListOfShape arguments;
        arguments.Append(prism); arguments.Append(cylinder.Shape());
        result.history->Merge(arguments, wedge);
        cutters.push_back(wedge.Shape());
    }
    for (const auto& cutter : cutters) {
        TopTools_ListOfShape objects, tools;
        objects.Append(result.shape); tools.Append(cutter);
        BRepAlgoAPI_Cut cut;
        cut.SetArguments(objects); cut.SetTools(tools);
        cut.SetNonDestructive(Standard_True);
        cut.Build();
        if (!cut.IsDone()) throw std::runtime_error("FILLET_CORNER_TRIM_FAILED");
        TopTools_ListOfShape arguments;
        arguments.Append(result.shape); arguments.Append(cutter);
        result.history->Merge(arguments, cut);
        result.shape = cut.Shape();
    }
    validate_body_solid_set(result.shape);
    return result;
}

// Offsetting must not enlarge the upstream uncertainty to hide C0 gaps.
// Boolean/fillet inputs can already carry larger tolerances than the usual
// 1e-5 mm floor, so preserve that measured baseline rather than rejecting it.
double shell_input_tolerance(const TopoDS_Shape& shape) {
    double tolerance = 0;
    for (TopExp_Explorer vertices(shape, TopAbs_VERTEX); vertices.More(); vertices.Next())
        tolerance = std::max(tolerance, BRep_Tool::Tolerance(TopoDS::Vertex(vertices.Current())));
    for (TopExp_Explorer edges(shape, TopAbs_EDGE); edges.More(); edges.Next())
        tolerance = std::max(tolerance, BRep_Tool::Tolerance(TopoDS::Edge(edges.Current())));
    return tolerance;
}

void validate_shell_offset(const TopoDS_Shape& shape, double toleranceLimit) {
    validate_body_solid_set(shape);
    if (shell_input_tolerance(shape) > toleranceLimit)
        throw std::runtime_error("SHELL_OFFSET_TOLERANCE_EXCEEDED");
}

void verify_shell_offset(ComposedModifier& candidate, double toleranceLimit, bool refineVertices = true) {
    validate_body_solid_set(candidate.shape);
    const double recorded = shell_input_tolerance(candidate.shape);
    double deviation=0,vertexDeviation=0;
    bool degenerate=false;
    for(TopExp_Explorer faces(candidate.shape,TopAbs_FACE);faces.More();faces.Next()) {
        const auto face=TopoDS::Face(faces.Current());
        for(TopExp_Explorer edges(face,TopAbs_EDGE);edges.More();edges.Next()) {
            const auto edge=TopoDS::Edge(edges.Current().Oriented(TopAbs_FORWARD));
            if(BRep_Tool::Degenerated(edge)){degenerate=true;continue;}
            if(!BRep_Tool::SameParameter(edge)||!BRep_Tool::SameRange(edge))
                throw std::runtime_error("SHELL_OFFSET_PCURVE_PARAMETER_MISMATCH");
            BRepLib_CheckCurveOnSurface check(edge,face);check.Perform();
            if(!check.IsDone()||!std::isfinite(check.MaxDistance()))throw std::runtime_error("SHELL_OFFSET_PCURVE_CHECK_FAILED");
            deviation=std::max(deviation,check.MaxDistance());
            TopoDS_Vertex first,last;TopExp::Vertices(edge,first,last);
            BRepAdaptor_Curve curve(edge);
            double f,l;const auto pc=BRep_Tool::CurveOnSurface(edge,face,f,l);
            const auto surface=BRep_Tool::Surface(face);
            for(const auto& end:{std::make_pair(first,curve.FirstParameter()),std::make_pair(last,curve.LastParameter())}) {
                if(end.first.IsNull())continue;
                const auto point=BRep_Tool::Pnt(end.first);
                const auto uv=pc->Value(end.second);
                const auto curveError=point.Distance(curve.Value(end.second));
                const auto surfaceError=point.Distance(surface->Value(uv.X(),uv.Y()));
                if(!std::isfinite(curveError)||!std::isfinite(surfaceError))throw std::runtime_error("SHELL_OFFSET_PCURVE_CHECK_FAILED");
                vertexDeviation=std::max({vertexDeviation,curveError,surfaceError});
            }
        }
    }
    if(!std::isfinite(deviation)||deviation>toleranceLimit) {
        std::clog << "shell stage=curve_precision deviation=" << deviation << " limit=" << toleranceLimit << '\n';
        throw std::runtime_error("SHELL_OFFSET_TOLERANCE_EXCEEDED");
    }
    if(vertexDeviation>toleranceLimit && refineVertices) {
        auto refined=refine_shell_junctions(candidate.shape,toleranceLimit);
        if(refined.changed) {
            candidate.history->Merge(refined.history);
            candidate.shape=refined.shape;
            verify_shell_offset(candidate,toleranceLimit,false);
            return;
        }
    }
    if(!std::isfinite(vertexDeviation)||vertexDeviation>toleranceLimit) {
        std::clog << "shell stage=vertex_precision deviation=" << vertexDeviation << " limit=" << toleranceLimit << '\n';
        throw std::runtime_error("SHELL_VERTEX_PRECISION_EXCEEDED");
    }
    deviation=std::max(deviation,vertexDeviation);
    if(recorded<=toleranceLimit)return;
    if(degenerate)throw std::runtime_error("SHELL_OFFSET_TOLERANCE_EXCEEDED:DEGENERATE_EDGE");
    // Only a proven conservative record can be capped, on an independent copy.
    // Preserve already valid records: they also guide OCCT's tolerant wire ordering.
    // Neither geometric supports nor the accepted error budget change.
    BRepBuilderAPI_Copy copy(candidate.shape,Standard_True,Standard_False);
    ShapeFix_ShapeTolerance().LimitTolerance(copy.Shape(),0,toleranceLimit,TopAbs_WIRE);
    validate_shell_offset(copy.Shape(),toleranceLimit);
    std::clog << "shell stage=tolerance recorded=" << recorded << " deviation=" << deviation
              << " limit=" << toleranceLimit << '\n';
    TopTools_ListOfShape source;source.Append(candidate.shape);
    candidate.history->Merge(source,copy);
    candidate.shape=copy.Shape();
}

template <typename Algorithm>
Handle(BRepTools_History) shell_offset_history(const TopoDS_Shape& input, Algorithm& algorithm) {
    Handle(BRepTools_History) history = new BRepTools_History();
    TopTools_IndexedMapOfShape sources, members;
    TopExp::MapShapes(input, sources);
    TopExp::MapShapes(algorithm.Shape(), members);
    for (int i = 1; i <= sources.Extent(); ++i) {
        const auto& source = sources(i);
        if (source.ShapeType() != TopAbs_FACE && source.ShapeType() != TopAbs_EDGE &&
            source.ShapeType() != TopAbs_VERTEX)
            continue;
        const auto modified = algorithm.Modified(source);
        const auto generated = algorithm.Generated(source);
        const bool retained = members.Contains(source);
        // SIMPLE reports the new offset image as Modified while retaining the
        // original boundary. The offset is new shell material boundary, not a
        // split/continuation of the surviving outside face/edge/vertex.
        for (TopTools_ListIteratorOfListOfShape it(modified); it.More(); it.Next()) {
            if (it.Value().IsSame(source))
                continue;
            if (retained)
                history->AddGenerated(source, it.Value());
            else
                history->AddModified(source, it.Value());
        }
        for (TopTools_ListIteratorOfListOfShape it(generated); it.More(); it.Next())
            if (!it.Value().IsSame(source))
                history->AddGenerated(source, it.Value());
        if (!retained && modified.IsEmpty() && generated.IsEmpty() && algorithm.IsDeleted(source))
            history->Remove(source);
    }
    return history;
}

void accumulate_shell_history(const Handle(BRepTools_History) & history,
                              const Handle(BRepTools_History) & branch, const TopoDS_Shape& input,
                              const TopoDS_Shape& result) {
    TopTools_IndexedMapOfShape sources, members;
    TopExp::MapShapes(input, sources);
    TopExp::MapShapes(result, members);
    for (int i = 1; i <= sources.Extent(); ++i) {
        const auto& source = sources(i);
        if (source.ShapeType() != TopAbs_FACE && source.ShapeType() != TopAbs_EDGE &&
            source.ShapeType() != TopAbs_VERTEX)
            continue;
        for (TopTools_ListIteratorOfListOfShape images(branch->Modified(source)); images.More();
             images.Next())
            if (!history->Modified(source).Contains(images.Value()))
                history->AddModified(source, images.Value());
        for (TopTools_ListIteratorOfListOfShape images(branch->Generated(source)); images.More();
             images.Next())
            if (!history->Generated(source).Contains(images.Value()))
                history->AddGenerated(source, images.Value());
        // Parallel wall branches can return the original operand boundary
        // directly, while another branch returns a trimmed copy of it. Keep
        // that exact surviving image in the union of branch histories too.
        if (members.Contains(source) && !history->Modified(source).Contains(source))
            history->AddModified(source, source);
    }
}

ComposedModifier simple_open_shell(const TopoDS_Shape& input,
                                   const std::vector<TopoDS_Shape>& removed, double thickness,
                                   double toleranceLimit) {
    TopoDS_Shell open;
    BRep_Builder builder;
    builder.MakeShell(open);
    for (TopExp_Explorer faces(input, TopAbs_FACE); faces.More(); faces.Next()) {
        if (std::none_of(removed.begin(), removed.end(),
                         [&](const auto& r) { return r.IsSame(faces.Current()); }))
            builder.Add(open, faces.Current());
    }
    BRepOffsetAPI_MakeThickSolid algorithm;
    algorithm.MakeThickSolidBySimple(open, -thickness);
    if (!algorithm.IsDone()) throw std::runtime_error("SHELL_SIMPLE_OFFSET_FAILED");
    validate_shell_offset(algorithm.Shape(), toleranceLimit);
    return {algorithm.Shape(), shell_offset_history(open, algorithm)};
}

// Mixed sharp/tangent connectivity (e.g. rectangle-to-circle lofts) is rejected
// by OCCT's whole-shell join algorithm. Offset each retained face independently,
// partition those walls together with the original body once, then assemble
// only wall cells inside the body. This trims real offset surfaces; it never closes
// gaps by increasing sewing tolerances or substitutes scaled profile sections.
ComposedModifier inward_face_shell(const TopoDS_Shape& input,
                                  const std::vector<TopoDS_Shape>& removed, double thickness, double toleranceLimit) {
    const auto started = std::chrono::steady_clock::now();
    auto stage = started;
    const auto measured = [&](const char* name) {
        const auto now = std::chrono::steady_clock::now();
        std::clog << "shell stage=" << name << " duration_ms=" << std::chrono::duration<double,std::milli>(now-stage).count() << std::endl;
        stage = now;
    };
    Handle(BRepTools_History) history = new BRepTools_History();
    TopTools_ListOfShape walls;
    for (TopExp_Explorer faces(input, TopAbs_FACE); faces.More(); faces.Next()) {
        const auto face = TopoDS::Face(faces.Current());
        if (std::any_of(removed.begin(), removed.end(), [&](const auto& r) { return r.IsSame(face); })) continue;
        // Keep each branch independent, including shared boundary vertices.
        BRepOffsetAPI_MakeThickSolid wall;
        BRepBuilderAPI_Copy faceCopy(face, Standard_True, Standard_False);
        wall.MakeThickSolidBySimple(faceCopy.Shape(), -thickness);
        if (!wall.IsDone()) throw std::runtime_error("SHELL_FACE_OFFSET_FAILED");
        validate_shell_offset(wall.Shape(), toleranceLimit);
        TopTools_ListOfShape faceSource; faceSource.Append(face);
        Handle(BRepTools_History) branch = new BRepTools_History(faceSource, faceCopy);
        branch->Merge(shell_offset_history(faceCopy.Shape(), wall));
        // Accumulate parallel branches before composing their Boolean history.
        accumulate_shell_history(history, branch, face, wall.Shape());
        walls.Append(wall.Shape());
    }
    if (walls.IsEmpty()) throw std::invalid_argument("SHELL_NO_RETAINED_FACES");
    // Face-normal layers only touch along a sharp concave circular edge.
    // Include the exact edge-distance join in the same partition, preserving
    // its native source edge and the constructive containment proof.
    for (auto& join : circular_shell_corner_walls(input, removed, thickness, toleranceLimit)) {
        validate_shell_offset(join.shape, toleranceLimit);
        accumulate_shell_history(history, join.history, input, join.shape);
        walls.Append(join.shape);
    }
    measured("wall_offsets");
    // One intersection data set for input and all walls. The previous union
    // followed by Common recomputed expensive offset/BSpline intersections.
    TopTools_ListOfShape arguments = walls;
    arguments.Append(input);
    BOPAlgo_CellsBuilder cells;
    cells.SetArguments(arguments);
    cells.SetNonDestructive(Standard_True);
    cells.SetUseOBB(Standard_True);
    cells.SetRunParallel(Standard_True);
    cells.Perform();
    if (cells.HasErrors()) throw std::runtime_error("SHELL_WALL_PARTITION_FAILED");
    measured("wall_partition");
    const TopTools_ListOfShape avoid;
    for (TopTools_ListIteratorOfListOfShape it(walls); it.More(); it.Next()) {
        TopTools_ListOfShape take; take.Append(input); take.Append(it.Value());
        cells.AddToResult(take, avoid, 1, Standard_False);
    }
    cells.RemoveInternalBoundaries();
    if (cells.HasErrors() || cells.HasWarnings()) throw std::runtime_error("SHELL_WALL_ASSEMBLY_FAILED");
    history->Merge(arguments, cells);
    ShapeUpgrade_UnifySameDomain simplify(cells.Shape(), Standard_True, Standard_True, Standard_False);
    simplify.Build();
    history->Merge(simplify.History());
    measured("wall_assembly");
    return {simplify.Shape(), history};
}

// A wire containing only INTERNAL edge uses is a Boolean section trace, not
// a material boundary. Canonicalize operands before further intersections so
// these auxiliary constraints do not create additional coincident fragments.
void prune_shell_internal_traces(ComposedModifier& candidate, double toleranceLimit, bool refineVertices = true) {
    const auto original = candidate.shape;
    Handle(ShapeBuild_ReShape) prune = new ShapeBuild_ReShape();
    std::vector<TopoDS_Shape> boundaries;
    for (TopExp_Explorer wires(original, TopAbs_WIRE); wires.More(); wires.Next()) {
        const auto wire=TopoDS::Wire(wires.Current());
        BRep_Builder builder;TopoDS_Wire boundary;builder.MakeWire(boundary);
        int kept=0,internal=0;
        for(TopoDS_Iterator edges(wire.Oriented(TopAbs_FORWARD));edges.More();edges.Next()) {
            if(edges.Value().Orientation()==TopAbs_INTERNAL)++internal;
            else {builder.Add(boundary,edges.Value());++kept;}
        }
        if(!internal){boundaries.push_back(wire);continue;}
        if(!kept){prune->Remove(wire);continue;}
        boundary.Closed(BRep_Tool::IsClosed(boundary));
        boundary.Orientation(wire.Orientation());
        prune->Replace(wire,boundary);
        boundaries.push_back(boundary);
    }
    const auto canonical = prune->Apply(original);
    auto changes = prune->History();
    TopTools_IndexedMapOfShape before, after;
    TopExp::MapShapes(original, before); TopExp::MapShapes(canonical, after);
    // Preserve real boundary containers exactly, rather than estimating their
    // unchanged domain through a volume integral containing internal traces.
    for (const auto& boundary : boundaries)
        if (!after.Contains(boundary)) throw std::runtime_error("SHELL_INTERNAL_TRACE_BOUNDARY_CHANGED");
    for (int i=1; i<=before.Extent(); ++i) {
        const auto& shape=before(i);
        if ((shape.ShapeType()==TopAbs_EDGE || shape.ShapeType()==TopAbs_VERTEX) && !after.Contains(shape))
            changes->Remove(shape);
    }
    candidate.history->Merge(changes);
    candidate.shape = canonical;
    verify_shell_offset(candidate, toleranceLimit, refineVertices);
}

// A multi-argument partition can lose coincident wall cells on expanding lofts.
// Keep the binary intersections separate and assemble them in source order.
// An opening-local, oblique, uniformly conditioned workspace avoids Boolean
// classification degeneracies. Thickness and precision scale together; the
// inverse restores model units and composes actual native transformation history.
ComposedModifier sequential_inward_face_shell(const TopoDS_Shape& input,
                                             const std::vector<TopoDS_Shape>& removed,
                                             double thickness, double toleranceLimit, double angle, double workspaceScale) {
    gp_Ax3 axes;
    bool foundFrame=false;
    for(const auto& selected:removed) {
        const auto face=TopoDS::Face(selected);
        BRepAdaptor_Surface surface(face);
        if(!foundFrame && surface.GetType()==GeomAbs_Plane){axes=surface.Plane().Position();foundFrame=true;}
        for(TopExp_Explorer edges(face,TopAbs_EDGE);edges.More();edges.Next()) {
            BRepAdaptor_Curve curve(TopoDS::Edge(edges.Current()));
            if(curve.GetType()==GeomAbs_Circle){axes=gp_Ax3(curve.Circle().Position());foundFrame=true;break;}
        }
        if(foundFrame)break;
    }
    gp_Trsf local;
    if(foundFrame)local.SetTransformation(axes);
    double bottom=std::numeric_limits<double>::infinity();
    for(TopExp_Explorer vertices(input,TopAbs_VERTEX);vertices.More();vertices.Next())
        bottom=std::min(bottom,BRep_Tool::Pnt(TopoDS::Vertex(vertices.Current())).Transformed(local).Z());
    if(!std::isfinite(bottom))throw std::runtime_error("SHELL_WORKSPACE_INVALID");
    gp_Trsf shift;shift.SetTranslation(gp_Vec(0,0,-bottom));
    gp_Trsf frame;
    frame.SetRotation(gp_Ax1(gp_Pnt(0,0,0), gp_Dir(1,1,1)), angle);
    // Condition the private workspace against OCCT's absolute Boolean floor.
    // Model units and the accepted model-space error budget remain unchanged.
    gp_Trsf scale;scale.SetScale(gp_Pnt(0,0,0),workspaceScale);
    frame=scale*frame*shift*local;
    const double workspaceThickness=thickness*workspaceScale;
    const double workspaceTolerance=toleranceLimit*workspaceScale;
    std::clog << "shell stage=workspace scale=" << workspaceScale << " angle_rad=" << angle << '\n';
    BRepBuilderAPI_Transform transform(input, frame, Standard_True);
    const auto working = transform.Shape();
    TopTools_ListOfShape source; source.Append(input);
    Handle(BRepTools_History) history = new BRepTools_History(source, transform);
    std::vector<TopoDS_Shape> closing;
    for (const auto& face : removed) closing.push_back(transform.ModifiedShape(face));
    Handle(BRepTools_History) branches = new BRepTools_History();
    std::vector<TopoDS_Shape> walls;
    for (TopExp_Explorer faces(working, TopAbs_FACE); faces.More(); faces.Next()) {
        const auto face = TopoDS::Face(faces.Current());
        if (std::any_of(closing.begin(), closing.end(), [&](const auto& r) { return r.IsSame(face); })) continue;
        BRepBuilderAPI_Copy copy(face, Standard_True, Standard_False);
        BRepOffsetAPI_MakeThickSolid offset;
        offset.MakeThickSolidBySimple(copy.Shape(), -workspaceThickness);
        if (!offset.IsDone()) throw std::runtime_error("SHELL_FACE_OFFSET_FAILED");
        validate_shell_offset(offset.Shape(), workspaceTolerance);
        TopTools_ListOfShape faceSource; faceSource.Append(face);
        Handle(BRepTools_History) branch = new BRepTools_History(faceSource, copy);
        branch->Merge(shell_offset_history(copy.Shape(), offset));
        TopTools_ListOfShape objects, tools;
        objects.Append(working); tools.Append(offset.Shape());
        BRepAlgoAPI_Common clip;
        clip.SetArguments(objects); clip.SetTools(tools);
        clip.SetNonDestructive(Standard_True);
        clip.Build();
        if (!clip.IsDone() || clip.HasWarnings()) throw std::runtime_error("SHELL_FACE_CLIP_FAILED");
        TopTools_ListOfShape args = objects; args.Append(tools);
        branch->Merge(args, clip);
        ComposedModifier wall{clip.Shape(), branch};
        prune_shell_internal_traces(wall, workspaceTolerance);
        std::clog << "shell stage=face_clip index=" << walls.size() << '\n';
        accumulate_shell_history(branches, branch, working, wall.shape);
        walls.push_back(wall.shape);
    }
    if (walls.empty()) throw std::invalid_argument("SHELL_NO_RETAINED_FACES");
    history->Merge(branches);
    auto result = walls.front();
    for (std::size_t i = 1; i < walls.size(); ++i) {
        const auto previous = result;
        TopTools_ListOfShape objects, tools;
        objects.Append(previous); tools.Append(walls[i]);
        BRepAlgoAPI_Fuse fuse;
        fuse.SetArguments(objects); fuse.SetTools(tools);
        fuse.SetNonDestructive(Standard_True); fuse.Build();
        if (!fuse.IsDone() || fuse.HasWarnings()) throw std::runtime_error("SHELL_WALL_UNION_FAILED");
        TopTools_ListOfShape args = objects; args.Append(tools);
        history->Merge(args, fuse);
        ComposedModifier candidate{fuse.Shape(), history};
        prune_shell_internal_traces(candidate, workspaceTolerance);
        std::clog << "shell stage=wall_union index=" << i << '\n';
        // The checked Fuse constructs the union. Retained-face interior
        // witnesses below independently verify wall material after assembly.
        validate_body_solid_set(candidate.shape);
        result = candidate.shape; history = candidate.history;
    }
    ShapeUpgrade_UnifySameDomain simplify(result, Standard_True, Standard_True, Standard_False);
    simplify.SetSafeInputMode(Standard_True); simplify.Build();
    history->Merge(simplify.History());
    ComposedModifier finished{simplify.Shape(), history};
    prune_shell_internal_traces(finished, workspaceTolerance);
    BRepBuilderAPI_Transform restore(finished.shape,frame.Inverted(),Standard_True);
    TopTools_ListOfShape beforeRestore;beforeRestore.Append(finished.shape);
    history->Merge(beforeRestore,restore);
    finished.shape=restore.Shape();
    // Repair native wire/edge representations on a private copy. The upstream
    // supports used for containment and material checks stay immutable.
    BRepBuilderAPI_Copy healingCopy(finished.shape,Standard_True,Standard_False);
    TopTools_ListOfShape beforeHealing;beforeHealing.Append(finished.shape);
    history->Merge(beforeHealing,healingCopy);
    ShapeFix_Shape healing(healingCopy.Shape());
    healing.SetPrecision(Precision::Confusion());
    healing.SetMinTolerance(Precision::Confusion());
    healing.SetMaxTolerance(toleranceLimit);
    healing.Perform();
    history->Merge(healing.Context()->History());
    finished.shape=healing.Shape();
    prune_shell_internal_traces(finished,toleranceLimit);
    const auto canonical = finished.shape;
    std::ostringstream encoded;BRepTools::Write(canonical,encoded);
    std::istringstream encodedInput(encoded.str());TopoDS_Shape decoded;BRep_Builder decoder;
    BRepTools::Read(decoded,encodedInput,decoder);
    validate_shell_offset(decoded,toleranceLimit);
    if(!has_ordered_surface_boundaries(canonical))throw std::runtime_error("SHELL_WIRE_ORDER_AMBIGUOUS");
    if (solid_count(canonical) != 1 || !BRepAlgoAPI_Check(canonical, Standard_False, Standard_True).IsValid())
        throw std::runtime_error("SHELL_WALL_SELF_INTERSECTION");
    TopExp_Explorer sourceSolid(input, TopAbs_SOLID), resultSolid(canonical, TopAbs_SOLID);
    BRepClass3d_SolidClassifier original(sourceSolid.Current()), material(resultSolid.Current());
    // Check actual material behind every retained source face, independently of
    // Boolean membership labels. Re-cutting nearly coincident operands can itself
    // produce self-intersection warnings and cannot serve as an independent proof.
    for (TopExp_Explorer faces(input, TopAbs_FACE); faces.More(); faces.Next()) {
        const auto face = TopoDS::Face(faces.Current());
        if (std::any_of(removed.begin(), removed.end(), [&](const auto& r) { return r.IsSame(face); })) continue;
        BRepAdaptor_Surface surface(face);
        double u0,u1,v0,v1; BRepTools::UVBounds(face,u0,u1,v0,v1);
        int checked = 0;
        for (double u : {.25,.5,.75}) for (double v : {.25,.5,.75}) {
            const double pu=u0+(u1-u0)*u, pv=v0+(v1-v0)*v;
            if (BRepClass_FaceClassifier(face,gp_Pnt2d(pu,pv),1e-7).State()!=TopAbs_IN) continue;
            gp_Pnt point; gp_Vec du,dv; surface.D1(pu,pv,point,du,dv);
            auto normal=du.Crossed(dv);
            if (normal.Magnitude()<=Precision::Confusion()) continue;
            normal.Normalize(); if(face.Orientation()==TopAbs_REVERSED)normal.Reverse();
            point.Translate(normal*(-.5*thickness));
            original.Perform(point,1e-7); if(original.State()!=TopAbs_IN)continue;
            material.Perform(point,1e-7);
            if(material.State()!=TopAbs_IN)throw std::runtime_error("SHELL_WALL_MATERIAL_LOST");
            ++checked;
        }
        if(!checked)throw std::runtime_error("SHELL_WALL_MATERIAL_UNVERIFIED");
    }
    return {canonical,history};
}

// Exact inward cavity for convex, all-planar solids. Small bevel faces may
// disappear during offset; half-space intersection handles that event without
// adopting OCCT's unchanged-input result. The analytic face offsets and every
// Boolean stage retain their real generated/modified/deleted history.
ComposedModifier convex_planar_shell(const TopoDS_Shape& input,
                                    const std::vector<TopoDS_Shape>& removed,
                                    double thickness,
                                    const std::function<double(const TopoDS_Shape&, double)>& local_value) {
    if (solid_count(input) != 1) throw std::invalid_argument("SHELL_PLANAR_FALLBACK_UNSUPPORTED");
    Bnd_Box bounds;
    BRepBndLib::Add(input, bounds);
    Standard_Real xmin, ymin, zmin, xmax, ymax, zmax;
    bounds.Get(xmin, ymin, zmin, xmax, ymax, zmax);
    const double extent = std::max({xmax-xmin, ymax-ymin, zmax-zmin, thickness}) * 2;
    TopoDS_Shape cavity = BRepPrimAPI_MakeBox(gp_Pnt(xmin-extent,ymin-extent,zmin-extent), gp_Pnt(xmax+extent,ymax+extent,zmax+extent)).Shape();
    Handle(BRepTools_History) history = new BRepTools_History();
    for (TopExp_Explorer faces(input, TopAbs_FACE); faces.More(); faces.Next()) {
        const auto face = TopoDS::Face(faces.Current());
        BRepAdaptor_Surface surface(face);
        if (surface.GetType() != GeomAbs_Plane) throw std::invalid_argument("SHELL_PLANAR_FALLBACK_UNSUPPORTED");
        auto plane = surface.Plane();
        auto normal = oriented_plane_normal(face, plane);
        const auto point = plane.Location();
        double minDistance = 0, maxDistance = 0;
        for (TopExp_Explorer vertices(input, TopAbs_VERTEX); vertices.More(); vertices.Next()) {
            const auto distance = gp_Vec(point, BRep_Tool::Pnt(TopoDS::Vertex(vertices.Current()))).Dot(gp_Vec(normal));
            minDistance = std::min(minDistance, distance);
            maxDistance = std::max(maxDistance, distance);
        }
        if (minDistance < -1e-6 && maxDistance > 1e-6) throw std::invalid_argument("SHELL_PLANAR_FALLBACK_NONCONVEX");
        if (maxDistance > 1e-6) normal.Reverse();
        if (std::any_of(removed.begin(), removed.end(), [&](const auto& r) { return r.IsSame(face); })) continue;
        plane.SetLocation(point.Translated(gp_Vec(normal) * -local_value(face, thickness)));
        const auto offsetFace = BRepBuilderAPI_MakeFace(plane).Face();
        const auto halfspace = BRepPrimAPI_MakeHalfSpace(offsetFace, plane.Location().Translated(gp_Vec(normal) * -extent)).Solid();
        history->AddGenerated(face, offsetFace);
        BRepAlgoAPI_Common clip(cavity, halfspace);
        clip.Build();
        if (!clip.IsDone() || clip.Shape().IsNull() || solid_count(clip.Shape()) == 0)
            throw std::invalid_argument("SHELL_THICKNESS_EXCEEDS_INTERIOR");
        TopTools_ListOfShape arguments;
        arguments.Append(cavity); arguments.Append(halfspace);
        history->Merge(arguments, clip);
        cavity = clip.Shape();
    }
    BRepAlgoAPI_Cut cut(input, cavity);
    cut.Build();
    if (!cut.IsDone()) throw std::runtime_error("MODIFIER_ALGORITHM_FAILED:SHELL:PLANAR");
    TopTools_ListOfShape arguments;
    arguments.Append(input); arguments.Append(cavity);
    history->Merge(arguments, cut);
    return {cut.Shape(), history};
}


// One Hole cutter, with source roles assigned at native construction. Fusion
// trims the main wall and counterbore shoulder through actual OCCT history.
ToolBuild add_hole_recess(ToolBuild tool, const ProfilePadSpec& spec) {
    const auto kind = spec.hole_kind.empty() ? "SIMPLE" : spec.hole_kind;
    if (kind == "SIMPLE")
        return tool;
    if (kind != "COUNTERBORE" && kind != "COUNTERSINK")
        throw std::invalid_argument("HOLE_KIND_INVALID");
    const double radius = spec.regions[0].outer.curves[0].radius, recess = spec.recess_diameter / 2;
    if (!std::isfinite(recess) || recess - radius <= Precision::Confusion())
        throw std::invalid_argument("HOLE_RECESS_DIAMETER_INVALID");
    double depth = spec.recess_depth;
    if (kind == "COUNTERSINK") {
        if (!std::isfinite(spec.countersink_angle) || spec.countersink_angle <= 0 ||
            spec.countersink_angle >= 3.14159265358979323846)
            throw std::invalid_argument("HOLE_COUNTERSINK_ANGLE_INVALID");
        depth = (recess - radius) / std::tan(spec.countersink_angle / 2);
    }
    if (!std::isfinite(depth) || depth <= Precision::Confusion())
        throw std::invalid_argument("HOLE_RECESS_DEPTH_INVALID");
    if (spec.extent == "BLIND" && depth >= spec.pad_length)
        throw std::invalid_argument("HOLE_RECESS_EXCEEDS_DEPTH");
    const auto frame = profile_frame(spec);
    gp_Dir axis = frame.normal;
    if (spec.reversed)
        axis.Reverse();
    const gp_Ax2 axes(frame.origin, axis, frame.u_direction);
    const auto point =
        profile_source(spec, "PROFILE_EDGE", spec.regions[0].outer.curves[0].entity_id);
    const auto named = [&](const std::string& role, const TopoDS_Shape& shape) {
        append_generated(tool, point,
                         {spec.feature_id,
                          "HOLE_" + kind + "_" + role,
                          {spec.regions[0].id, spec.regions[0].outer.curves[0].entity_id}},
                         shape);
    };
    const auto record = [&](auto& primitive) {
        named(kind == "COUNTERSINK" ? "CONE" : "WALL", primitive.LateralFace());
        named("START_CAP", primitive.BottomFace());
        named(kind == "COUNTERBORE" ? "SHOULDER" : "END_CAP", primitive.TopFace());
        for (TopExp_Explorer edges(primitive.BottomWire(), TopAbs_EDGE); edges.More(); edges.Next())
            if (BRepAdaptor_Curve(TopoDS::Edge(edges.Current())).GetType() == GeomAbs_Circle)
                named("MOUTH", edges.Current());
        if (kind == "COUNTERBORE")
            for (TopExp_Explorer edges(primitive.TopWire(), TopAbs_EDGE); edges.More();
                 edges.Next())
                if (BRepAdaptor_Curve(TopoDS::Edge(edges.Current())).GetType() == GeomAbs_Circle)
                    named("SHOULDER_OUTER", edges.Current());
    };
    TopoDS_Shape recessShape;
    if (kind == "COUNTERBORE") {
        BRepPrimAPI_MakeCylinder builder(axes, recess, depth);
        recessShape = builder.Shape();
        record(builder.Cylinder());
    } else {
        BRepPrimAPI_MakeCone builder(axes, recess, radius, depth);
        recessShape = builder.Shape();
        record(builder.Cone());
    }
    if (spec.extent=="TO_NEXT" || spec.extent=="TO_LAST" || spec.extent=="TO_SURFACE") {
        // Check every trimmed end patch in the drilling frame. The shoulder
        // must leave a positive cylindrical part even at the nearest limit.
        gp_Trsf to_axis;
        to_axis.SetTransformation(gp_Ax3(axes));
        Bnd_Box ends;
        for (const auto& item : tool.named) {
            if (item.ref.output_slot.rfind("END_CAP/",0)!=0 || item.shape.ShapeType()!=TopAbs_FACE) continue;
            BRepBuilderAPI_Transform placed(item.shape,to_axis,Standard_True);
            BRepBndLib::AddOptimal(placed.Shape(),ends,Standard_False,Standard_False);
            BRepAdaptor_Surface support(TopoDS::Face(item.shape));
            if (support.GetType()==GeomAbs_Plane) {
                const auto plane=support.Plane();
                const gp_Vec normal(plane.Axis().Direction());
                const double direction=normal.Dot(gp_Vec(axis));
                const double distance=normal.Dot(gp_Vec(frame.origin,plane.Location()));
                const double slope=std::sqrt(std::max(0.,1-direction*direction));
                const double end_radius=kind=="COUNTERBORE"?recess:radius;
                if (std::abs(direction)<=Precision::Angular() ||
                    distance/direction <= std::max(recess*slope/std::abs(direction),
                         depth+end_radius*slope/std::abs(direction))+Precision::Confusion())
                    throw std::invalid_argument("HOLE_RECESS_EXCEEDS_DEPTH");
            }
        }
        if (ends.IsVoid() || ends.CornerMin().Z()<=depth+Precision::Confusion())
            throw std::invalid_argument("HOLE_RECESS_EXCEEDS_DEPTH");
    }
    if (spec.extent == "TO_PLANE") {
        // Bound the complete exact recess in the terminal plane frame. The
        // centre ray alone misses an inclined plane intersecting the wide mouth.
        const gp_Pln plane(gp_Pnt(spec.termination_origin.x, spec.termination_origin.y,
                                  spec.termination_origin.z),
                           gp_Dir(spec.termination_normal.x, spec.termination_normal.y,
                                  spec.termination_normal.z));
        gp_Trsf to_plane;
        to_plane.SetTransformation(plane.Position());
        BRepBuilderAPI_Transform placed(recessShape, to_plane, Standard_True);
        Bnd_Box bounds;
        BRepBndLib::AddOptimal(placed.Shape(), bounds, Standard_False, Standard_False);
        Standard_Real xmin,ymin,zmin,xmax,ymax,zmax;
        bounds.Get(xmin,ymin,zmin,xmax,ymax,zmax);
        const double denominator = gp_Vec(plane.Axis().Direction()).Dot(gp_Vec(axis));
        const double tolerance = std::max(1e-7, topology_linear_tolerance_meters * 1000);
        if (std::max(zmin / denominator, zmax / denominator) >= -tolerance)
            throw std::invalid_argument("TO_PLANE_HOLE_RECESS_INTERSECTION");
    }
    BRepAlgoAPI_Fuse fuse;
    TopTools_ListOfShape objects, tools;
    objects.Append(tool.shape);
    tools.Append(recessShape);
    fuse.SetArguments(objects);
    fuse.SetTools(tools);
    fuse.SetNonDestructive(Standard_True);
    fuse.Build();
    if (!fuse.IsDone() || fuse.HasErrors())
        throw std::runtime_error("HOLE_TOOL_FUSION_FAILED");
    auto mapped = map_named_shapes(tool.named, fuse, fuse.Shape());
    ShapeUpgrade_UnifySameDomain unify(fuse.Shape(), Standard_True, Standard_True, Standard_False);
    unify.SetSafeInputMode(Standard_True);
    unify.Build();
    mapped = map_named_history(mapped, unify.History(), unify.Shape());
    tool.shape = unify.Shape();
    auto closure = complete_boolean_topology_naming(tool.shape, mapped, spec.feature_id);
    tool.generated.insert(tool.generated.end(), closure.begin(), closure.end());
    tool.named = std::move(mapped);
    validate_body_solid_set(tool.shape);
    return tool;
}

ToolBuild build_generator_side(const ProfilePadSpec&, const TopoDS_Shape&, const std::vector<NamedShape>&,
                               const PartRuntimeOptions*, bool, const FaceProfile*);
ToolBuild make_hole_tool(const ProfilePadSpec& spec, const TopoDS_Shape& target,
                         const gp_Trsf& placement,bool require_material, const std::vector<NamedShape>& stock_names) {
    if (spec.body_operation!="REMOVE" || target.IsNull())
        throw std::invalid_argument("HOLE_REQUIRES_TARGET_BODY");
    if(!spec.hole_positions.empty()) {
        if(spec.hole_positions.size()>128)throw std::invalid_argument("HOLE_POSITION_BUDGET");
        ToolBuild group;group.feature_id=spec.feature_id;std::set<std::string> ids;
        for(const auto& p:spec.hole_positions) {
            if(!ids.insert(p.region.id).second)throw std::invalid_argument("HOLE_POSITION_DUPLICATE");
            auto single=spec;single.hole_positions.clear();single.profile_feature_id=p.profile_feature_id;single.regions={p.region};single.plane_origin=p.origin;single.plane_normal=p.normal;single.plane_u_direction=p.u_direction;
            auto tool=make_hole_tool(single,target,placement,require_material,stock_names);
            if(group.shape.IsNull()){group=std::move(tool);continue;}
            BRepAlgoAPI_Fuse fuse(group.shape,tool.shape);fuse.Build();if(!fuse.IsDone())throw std::invalid_argument("HOLE_GROUP_FUSE_FAILED");
            group.named.insert(group.named.end(),tool.named.begin(),tool.named.end());group.named=map_named_shapes(group.named,fuse,fuse.Shape());group.generated.insert(group.generated.end(),tool.generated.begin(),tool.generated.end());group.shape=fuse.Shape();
        }
        return group;
    }
    if (spec.regions.size()!=1 || spec.regions[0].outer.curves.size()!=1 ||
        !spec.regions[0].holes.empty() || spec.regions[0].outer.curves[0].kind!="CIRCLE")
        throw std::invalid_argument("HOLE_SINGLE_CIRCLE_REQUIRED");
    if (!std::isfinite(spec.regions[0].outer.curves[0].radius) || spec.regions[0].outer.curves[0].radius<=0)
        throw std::invalid_argument("HOLE_DIAMETER_INVALID");
    auto generator_spec = spec;
    generator_spec.generator="LINEAR_EXTRUDE";
    generator_spec.extent="FINITE";
    if (spec.extent=="BLIND") {
        if (!std::isfinite(spec.pad_length) || spec.pad_length<=0)
            throw std::invalid_argument("HOLE_DEPTH_INVALID");
    } else if (spec.extent=="THROUGH_ALL") {
        const auto frame=profile_frame(spec);
        gp_Dir axis=frame.normal;
        if (spec.reversed) axis.Reverse();
        const gp_Ax3 axes(frame.origin.Transformed(placement),axis.Transformed(placement),
                         frame.u_direction.Transformed(placement));
        gp_Trsf to_axis;to_axis.SetTransformation(axes);
        BRepBuilderAPI_Transform transformed(target,to_axis,Standard_True);
        Bnd_Box bounds;BRepBndLib::AddOptimal(transformed.Shape(),bounds,Standard_False,Standard_False);
        Standard_Real xmin,ymin,zmin,xmax,ymax,high;
        bounds.Get(xmin,ymin,zmin,xmax,ymax,high);
        if (!std::isfinite(high) || high<=1e-7)
            throw std::invalid_argument("HOLE_NO_MATERIAL_INTERSECTION");
        // A BREP bound in the transformed ray frame, with a tolerance margin.
        // The origin is never shifted behind its start plane.
        generator_spec.pad_length=high+std::max(1e-5,high*1e-6);
    } else if (spec.extent=="TO_PLANE" || spec.extent=="TO_SURFACE" ||
               spec.extent=="TO_NEXT" || spec.extent=="TO_LAST") {
        generator_spec.extent=spec.extent;
    } else throw std::invalid_argument("HOLE_EXTENT_INVALID");
    auto effective=spec;
    double tip_height=0;
    if(spec.drill_tip_angle!=0) {
        if(spec.extent!="BLIND"||!std::isfinite(spec.drill_tip_angle)||spec.drill_tip_angle<=0||spec.drill_tip_angle>=std::acos(-1.0)||(spec.depth_convention!="TIP"&&spec.depth_convention!="CYLINDER"))throw std::invalid_argument("HOLE_DRILL_TIP_INVALID");
        tip_height=spec.regions[0].outer.curves[0].radius/std::tan(spec.drill_tip_angle/2);
        if(spec.depth_convention=="TIP")generator_spec.pad_length-=tip_height;
        if(generator_spec.pad_length<=1e-7)throw std::invalid_argument("HOLE_TIP_EXCEEDS_DEPTH");
        effective.pad_length=generator_spec.pad_length;
    }
    auto tool = generator_spec.extent=="FINITE" ? make_profile_tool(generator_spec)
        : build_generator_side(generator_spec,target,stock_names,nullptr,false,nullptr);
    if(tip_height>0) {
        const auto frame=profile_frame(spec);gp_Dir axis=frame.normal;if(spec.reversed)axis.Reverse();
        const auto origin=frame.origin.Translated(gp_Vec(axis).Multiplied(generator_spec.pad_length));
        BRepPrimAPI_MakeCone cone(gp_Ax2(origin,axis,frame.u_direction),spec.regions[0].outer.curves[0].radius,0,tip_height);
        const auto source=profile_source(spec,"PROFILE_EDGE",spec.regions[0].outer.curves[0].entity_id);
        append_generated(tool,source,{spec.feature_id,"HOLE_DRILL_TIP",{spec.regions[0].id,spec.regions[0].outer.curves[0].entity_id}},cone.Cone().LateralFace());
        BRepAlgoAPI_Fuse fuse(tool.shape,cone.Shape());fuse.Build();if(!fuse.IsDone())throw std::invalid_argument("HOLE_DRILL_TIP_FAILED");
        tool.named=map_named_shapes(tool.named,fuse,fuse.Shape());tool.shape=fuse.Shape();
    }
    tool=add_hole_recess(std::move(tool),effective);
    if(require_material){TopTools_ListOfShape objects,targets;objects.Append(tool.shape);targets.Append(target);BRepAlgoAPI_Common common;common.SetArguments(objects);common.SetTools(targets);common.SetNonDestructive(Standard_True);common.Build();if(!common.IsDone()||!has_material(common.Shape()))throw std::invalid_argument("HOLE_POSITION_NO_MATERIAL_INTERSECTION:"+spec.profile_feature_id+":"+spec.regions[0].outer.curves[0].entity_id);}
    return tool;
}

FaceProfile prepare_face_profile(ProfilePadSpec& spec) {
    const auto names = frozen_loft_supports(spec, true);
    const SemanticTopologyRef target{spec.profile_face.feature_id, spec.profile_face.output_slot,
                                     spec.profile_face.source_ids};
    FaceProfile result;
    for (const auto& n : names) {
        if (n.shape.ShapeType() != TopAbs_FACE || !same_ref(n.ref, target)) continue;
        if (!result.face.IsNull()) throw std::invalid_argument("PROFILE_FACE_AMBIGUOUS");
        result.face = TopoDS::Face(n.shape);
    }
    if (result.face.IsNull()) throw std::invalid_argument("PROFILE_FACE_UNRESOLVED");
    BRepAdaptor_Surface surface(result.face);
    if (surface.GetType() != GeomAbs_Plane) throw std::invalid_argument("PROFILE_FACE_NOT_PLANAR");
    const auto plane = surface.Plane();
    result.origin = plane.Location();
    auto normal = plane.Axis().Direction();
    if (result.face.Orientation() == TopAbs_REVERSED) normal.Reverse();
    const auto u = plane.XAxis().Direction();
    spec.plane_origin = {result.origin.X(), result.origin.Y(), result.origin.Z()};
    spec.plane_normal = {normal.X(), normal.Y(), normal.Z()};
    spec.plane_u_direction = {u.X(), u.Y(), u.Z()};
    ProfileRegionSpec region;
    region.id = "face/" + make_geometry_id(ref_key(target)).substr(7);
    spec.profile_origins.push_back({region.id, {spec.profile_face}});
    TopTools_IndexedMapOfShape edges;
    TopExp::MapShapes(result.face, TopAbs_EDGE, edges);
    if (edges.IsEmpty() || edges.Extent() > 4096) throw std::invalid_argument("PROFILE_FACE_EDGE_BUDGET");
    for (const auto& n : names) {
        if (n.shape.ShapeType() != TopAbs_EDGE || !edges.Contains(n.shape)) continue;
        ProfileCurveSpec curve;
        curve.entity_id = "edge/" + make_geometry_id(ref_key(n.ref)).substr(7);
        const FeatureTopologyRef source{n.ref.feature_id, n.ref.output_slot, n.ref.source_ids};
        for (const auto* suffix : {"", "/START", "/END"})
            spec.profile_origins.push_back({curve.entity_id + suffix, {source}});
        region.outer.curves.push_back(std::move(curve));
        result.edges.push_back(TopoDS::Edge(n.shape));
    }
    if (result.edges.size() != static_cast<std::size_t>(edges.Extent()))
        throw std::invalid_argument("PROFILE_FACE_BOUNDARY_UNRESOLVED");
    spec.regions.push_back(std::move(region));
    return result;
}

ToolBuild build_generator_side(const ProfilePadSpec& spec,const TopoDS_Shape& input_shape,const std::vector<NamedShape>& input_named,const PartRuntimeOptions* runtime, bool directional, const FaceProfile* exact) {
 if(spec.generator=="SWEEP")return make_sweep_tool(spec,runtime);
 if(spec.generator=="LOFT")return make_loft_tool(spec,runtime);
 if(spec.generator=="HOLE")return make_hole_tool(spec,input_shape,gp_Trsf(),true,input_named);
                auto generator_spec = spec;
                if (spec.generator == "LINEAR_EXTRUDE" || spec.generator.empty()) {
                    auto frame = profile_frame(spec);
                    const auto axis = extrusion_ray(spec, frame);
                    double start = spec.start_offset, length = spec.pad_length;
                    if (spec.extent == "SYMMETRIC")
                        start -= length / 2;
                    else if (spec.extent == "TWO_SIDED") {
                        validate_positive(spec.second_length, "second length");
                        start -= spec.second_length;
                        length += spec.second_length;
                    } else if (spec.extent == "THROUGH_ALL") {
                        if (spec.body_operation != "REMOVE" || input_shape.IsNull())
                            throw std::invalid_argument("THROUGH_ALL_REQUIRES_CUT_TARGET");
                        Bnd_Box box;
                        BRepBndLib::Add(input_shape, box);
                        const auto bounds = to_bbox(box);
                        double low = std::numeric_limits<double>::infinity(), high = -low;
                        for (double x : {bounds.min.x, bounds.max.x})
                            for (double y : {bounds.min.y, bounds.max.y})
                                for (double z : {bounds.min.z, bounds.max.z}) {
                                    double projection = gp_Vec(frame.origin, gp_Pnt(x, y, z)).Dot(gp_Vec(frame.normal)) /
                                                        axis.Dot(gp_Vec(frame.normal));
                                    low = std::min(low, projection);
                                    high = std::max(high, projection);
                                }
                        const double margin = std::max(1e-5, (high - low) * 1e-6);
                        if (directional) {
                            length = high - start + margin;
                            if (length <= margin) throw std::invalid_argument("THROUGH_ALL_TARGET_BEHIND");
                        } else {
                            start += low - margin;
                            length = high - low + 2 * margin;
                        }
                    } else if (!spec.extent.empty() && spec.extent != "FINITE" && spec.extent != "TO_PLANE" && spec.extent!="TO_NEXT" && spec.extent!="TO_LAST" && spec.extent!="TO_SURFACE")
                        throw std::invalid_argument("INVALID_EXTRUDE_EXTENT");
                    auto origin = frame.origin.Translated(axis.Multiplied(start));
                    generator_spec.plane_origin = {origin.X(), origin.Y(), origin.Z()};
                    generator_spec.plane_normal = {frame.normal.X(), frame.normal.Y(),
                                                   frame.normal.Z()};
                    generator_spec.plane_u_direction = {
                        frame.u_direction.X(), frame.u_direction.Y(), frame.u_direction.Z()};
                    generator_spec.pad_length = length;
                    for (auto& region : generator_spec.regions) {
                        region.source_origin.x += axis.X() * start;
                        region.source_origin.y += axis.Y() * start;
                        region.source_origin.z += axis.Z() * start;
                    }
                }
                TopoDS_Shape stop;std::vector<NamedShape> stop_names;
                if(spec.extent=="TO_NEXT" || spec.extent=="TO_LAST") {
                    if(input_shape.IsNull())throw std::invalid_argument("TO_NEXT_REQUIRES_TARGET_BODY");
                    stop=input_shape;for(const auto& named:input_named)if(named.shape.ShapeType()==TopAbs_FACE)stop_names.push_back(named);
                } else if(spec.extent=="TO_SURFACE") {
                    if(spec.tools.empty())throw std::invalid_argument("TO_SURFACE_SOURCE_REQUIRED");
                    const auto refs=frozen_loft_supports(spec);std::size_t found=0;
                    for(const auto& named:refs)if(same_ref(named.ref,{spec.termination_surface.feature_id,spec.termination_surface.output_slot,spec.termination_surface.source_ids})){stop=named.shape;stop_names.push_back(named);++found;}
                    if(found!=1)throw std::invalid_argument("TO_SURFACE_REFERENCE_UNRESOLVED");
                    const BRepAdaptor_Surface surface(TopoDS::Face(stop));
                    if(surface.GetType()==GeomAbs_Plane) {
                        // The underlying plane extends beyond the selected
                        // trimming wire. Compute exact ray bounds over the
                        // consumer profile, as for a datum termination plane.
                        const auto plane=surface.Plane();const auto origin=plane.Location();const auto normal=plane.Axis().Direction();
                        generator_spec.extent="TO_PLANE";
                        generator_spec.termination_origin={origin.X(),origin.Y(),origin.Z()};
                        generator_spec.termination_normal={normal.X(),normal.Y(),normal.Z()};
                    }
                }
                return make_profile_tool(generator_spec,stop,stop_names,exact);
}

ToolBuild build_generator_tool(const ProfilePadSpec& spec, const TopoDS_Shape& stock,
                               const std::vector<NamedShape>& stock_names,
                               const PartRuntimeOptions* runtime, const FaceProfile* exact = nullptr) {
    if (!spec.profile_face.feature_id.empty() && !exact) {
        if (spec.generator != "LINEAR_EXTRUDE" || !spec.regions.empty() || !spec.profile_origins.empty() || spec.rib)
            throw std::invalid_argument("PROFILE_FACE_CONFLICT");
        auto prepared = spec;
        const auto face = prepare_face_profile(prepared);
        return build_generator_tool(prepared, stock, stock_names, runtime, &face);
    }
    const bool both = !spec.opposite_extent.empty();
    if (!both && spec.opposite_offset != 0)
        throw std::invalid_argument("OPPOSITE_OFFSET_REQUIRES_TARGET");
    if (!both && spec.extrusion_draft == 0)
        return build_generator_side(spec, stock, stock_names, runtime, false, exact);
    if (spec.generator != "LINEAR_EXTRUDE" || spec.rib)
        throw std::invalid_argument("LINEAR_EXTRUSION_REQUIRED");
    if (!std::isfinite(spec.extrusion_draft) ||
        std::abs(spec.extrusion_draft) >= 1.5707963267948966)
        throw std::invalid_argument("EXTRUSION_DRAFT_INVALID");
    auto tool = build_generator_side(spec, stock, stock_names, runtime, both, exact);
    if (both) {
        const bool associative = spec.opposite_extent == "TO_PLANE" || spec.opposite_extent == "TO_SURFACE" ||
                                 spec.opposite_extent == "TO_NEXT" || spec.opposite_extent == "TO_LAST";
        if (spec.extent == "SYMMETRIC" || spec.extent == "TWO_SIDED" ||
            (!associative && spec.opposite_extent != "FINITE" && spec.opposite_extent != "THROUGH_ALL") ||
            (!associative && spec.opposite_offset != 0) || !std::isfinite(spec.opposite_offset))
            throw std::invalid_argument("OPPOSITE_LIMIT_INVALID");
        auto back = spec;
        back.extent = spec.opposite_extent;
        back.pad_length = spec.second_length;
        back.reversed = !spec.reversed;
        back.start_offset = -spec.start_offset;
        back.end_offset = spec.opposite_offset;
        back.termination_surface = spec.opposite_surface;
        back.termination_origin = spec.opposite_origin;
        back.termination_normal = spec.opposite_normal;
        auto other = build_generator_side(back, stock, stock_names, runtime, true, exact);
        // The two inner caps are construction faces. Only the outer limit
        // of the reverse extrusion supplies the final start cap and rim.
        auto inner = [](const auto& ref) { return ref.output_slot.rfind("START_", 0) == 0; };
        auto reverse_role = [](auto& ref) {
            if (ref.output_slot.rfind("END_", 0) == 0)
                ref.output_slot.replace(0, 4, "START_");
        };
        tool.named.erase(std::remove_if(tool.named.begin(), tool.named.end(),
                                        [&](const auto& n) { return inner(n.ref); }),
                         tool.named.end());
        tool.generated.erase(std::remove_if(tool.generated.begin(), tool.generated.end(),
                                            [&](const auto& n) { return inner(n.result); }),
                             tool.generated.end());
        for (auto& n : other.named) {
            if (inner(n.ref))
                continue;
            reverse_role(n.ref);
            tool.named.push_back(std::move(n));
        }
        for (auto& n : other.generated) {
            if (n.result.output_slot.rfind("END_", 0) != 0)
                continue;
            reverse_role(n.result);
            tool.generated.push_back(std::move(n));
        }
        BRepAlgoAPI_Fuse join;
        TopTools_ListOfShape left, right;
        left.Append(tool.shape);
        right.Append(other.shape);
        join.SetArguments(left);
        join.SetTools(right);
        join.SetNonDestructive(Standard_True);
        join.Build();
        if (!join.IsDone() || join.Shape().IsNull())
            throw std::invalid_argument("EXTRUSION_LIMIT_JOIN_FAILED");
        auto names = map_named_shapes(tool.named, join, join.Shape());
        auto joined = unify_faces(join.Shape(), names, spec.feature_id, nullptr, true);
        tool.shape = joined.shape;
        tool.named = std::move(joined.named);
        tool.generated.insert(tool.generated.end(), joined.derived.begin(), joined.derived.end());
    }
    if (spec.extrusion_draft != 0) {
        const auto frame = profile_frame(spec);
        const auto ray = extrusion_ray(spec, frame);
        const gp_Pln neutral(frame.origin.Translated(ray.Multiplied(spec.start_offset)),
                             frame.normal);
        const char* stage = "EXTRUSION_DRAFT_FACE_FAILED";
        try {
            BRepOffsetAPI_DraftAngle taper(tool.shape);
            TopTools_IndexedMapOfShape sides;
            for (const auto& n : tool.named) {
                if (n.ref.output_slot.rfind("SIDE_FROM_PROFILE_EDGE/", 0) != 0 ||
                    n.shape.ShapeType() != TopAbs_FACE || sides.Contains(n.shape))
                    continue;
                const auto face = TopoDS::Face(n.shape);
                taper.Add(face, gp_Dir(ray), spec.extrusion_draft, neutral);
                if (!taper.AddDone())
                    throw std::invalid_argument("EXTRUSION_DRAFT_FACE_FAILED");
                sides.Add(face);
                for (const auto& connected : taper.ModifiedFaces())
                    sides.Add(connected);
            }
            if (sides.IsEmpty())
                throw std::invalid_argument("EXTRUSION_DRAFT_SIDES_MISSING");
            stage = "EXTRUSION_DRAFT_BUILD_FAILED";
            taper.Build();
            if (!taper.IsDone() || taper.Shape().IsNull() ||
                !BRepCheck_Analyzer(taper.Shape()).IsValid())
                throw std::invalid_argument("EXTRUSION_DRAFT_FAILED");
            stage = "EXTRUSION_DRAFT_HISTORY_FAILED";
            tool.named = map_named_shapes(tool.named, taper, taper.Shape());
            tool.shape = taper.Shape();
        } catch (const Standard_Failure&) {
            throw std::invalid_argument(stage);
        }
    }
    return tool;
}

bool reexecution_generator(const std::string& type) {
 return type=="LINEAR_EXTRUDE"||type=="REVOLVE"||type=="SWEEP"||type=="LOFT"||type=="HOLE";
}
ProfilePadSpec reexecution_definition(const ProfilePadSpec& source,const ProfilePadSpec& pattern,const PatternPlacement& member) {
 auto out=source;const auto transform=pattern_transform(member);const bool reflection=transform.IsNegative();
 out.feature_id=pattern.feature_id+"/reexecution/"+std::to_string(member.slot)+"/"+source.feature_id;
 const auto point=[&](const Vec3& value){const auto p=gp_Pnt(value.x,value.y,value.z).Transformed(transform);return Vec3{p.X(),p.Y(),p.Z()};};
 const auto direction=[&](const Vec3& value,bool normal){gp_Vec d(value.x,value.y,value.z);d.Transform(transform);if(normal&&reflection)d.Reverse();return Vec3{d.X(),d.Y(),d.Z()};};
 if (!source.profile_face.feature_id.empty()) throw std::invalid_argument("PROFILE_FACE_REEXECUTION_UNSUPPORTED");
 for(auto& region:out.regions) {
     region.source_origin=point(region.source_origin);
     region.source_normal=direction(region.source_normal,true);
     region.source_u=direction(region.source_u,false);
 }
 out.extrusion_direction=direction(source.extrusion_direction,true);
 const auto frame=profile_frame(source);out.plane_origin=point({frame.origin.X(),frame.origin.Y(),frame.origin.Z()});out.plane_normal=direction({frame.normal.X(),frame.normal.Y(),frame.normal.Z()},true);out.plane_u_direction=direction({frame.u_direction.X(),frame.u_direction.Y(),frame.u_direction.Z()},false);
 if(reflection&&(source.generator=="LINEAR_EXTRUDE"||source.generator=="REVOLVE"||source.generator=="HOLE"))out.reversed=!out.reversed;
 for(auto& p:out.hole_positions){p.origin=point(p.origin);p.normal=direction(p.normal,true);p.u_direction=direction(p.u_direction,false);}
 for(auto& section:out.sections){section.origin=point(section.origin);section.normal=direction(section.normal,true);section.u_direction=direction(section.u_direction,false);section.point=point(section.point);}
 if(!out.sweep_path.curves.empty()){auto& path=out.sweep_path;path.plane_origin=point(path.plane_origin);path.plane_normal=direction(path.plane_normal,true);path.plane_u_direction=direction(path.plane_u_direction,false);}
 // Termination/support faces, datum planes and explicitly referenced end
 // directions remain fixed external inputs. Only generator-local frames move.
 return out;
}
ToolBuild name_reexecution_member(ToolBuild source,const ProfilePadSpec& pattern,const PatternPlacement& member,const std::string& seed_id) {
 const auto local=source.feature_id;
 const auto ref=[&](const SemanticTopologyRef& r){if(r.feature_id!=local)return r;return SemanticTopologyRef{pattern.feature_id,"MEMBER/"+std::to_string(member.slot)+"/"+make_geometry_id(ref_key(r)),r.source_ids};};
 for(auto& named:source.named)named.ref=ref(named.ref);
 for(auto& lineage:source.generated){lineage.result=ref(lineage.result);for(auto& input:lineage.sources)input=ref(input);lineage.sources.push_back({seed_id,"FEATURE_DEFINITION",{seed_id}});}
 source.feature_id=pattern.feature_id;return source;
}

ToolBuild rebuild_through_hole(const ThroughHoleTool& recipe, const TopoDS_Shape& target) {
    if (recipe.definition.generator!="HOLE" || recipe.definition.extent!="THROUGH_ALL")
        throw std::invalid_argument("PATTERN_REEXECUTION_UNSUPPORTED");
    gp_Trsf placement;
    for (const auto& copy : recipe.copies)
        placement=pattern_transform(copy.placement)*placement;
    auto tool=make_hole_tool(recipe.definition,target,placement);
    auto closure=complete_boolean_topology_naming(tool.shape,tool.named,recipe.definition.feature_id);
    tool.generated.insert(tool.generated.end(),closure.begin(),closure.end());
    for (const auto& copy : recipe.copies)
        tool=transform_pattern_tool(tool,copy);
    return tool;
}

struct SplitSurface {
    TopoDS_Face face;
    SemanticTopologyRef ref;
};
SplitSurface split_surface(const ProfilePadSpec& spec) {
    if (!spec.split_surface)
        return {};
    const auto source = detail::read_geometry_input(*spec.split_surface);
    const auto faces = detail::geometry_features::members(source.shape, TopAbs_FACE);
    if (faces.size() != 1 || TopExp_Explorer(source.shape, TopAbs_SOLID).More())
        throw std::invalid_argument("SPLIT_SURFACE_SINGLE_FACE_REQUIRED");
    const auto face = TopoDS::Face(faces.front());
    return {face, detail::geometry_features::named(source, face).ref};
}

// Determine the local material side where a descendant enters the cut.
// Only actual points of contact count. No nearest projection is selected.
std::string split_image_side(const TopoDS_Shape& shape, const TopoDS_Face& tool) {
    double u0, u1, v0, v1;
    BRepTools::UVBounds(tool, u0, u1, v0, v1);
    const auto surface = BRep_Tool::Surface(tool);
    int side = 0;
    const auto record = [&](const gp_Pnt& p, const gp_Vec& inward) {
        GeomAPI_ProjectPointOnSurf hit(p, surface, u0, u1, v0, v1);
        for (int i = 1; i <= hit.NbPoints(); ++i) {
            if (hit.Distance(i) > Precision::Confusion() * 4)
                continue;
            double u, v;
            hit.Parameters(i, u, v);
            gp_Pnt q;
            gp_Vec du, dv;
            surface->D1(u, v, q, du, dv);
            auto n = du.Crossed(dv);
            if (tool.Orientation() == TopAbs_REVERSED)
                n.Reverse();
            if (n.Magnitude() <= Precision::Confusion() ||
                inward.Magnitude() <= Precision::Confusion())
                continue;
            const double dot = n.Normalized().Dot(inward.Normalized());
            if (std::abs(dot) < 1e-8)
                continue;
            const int current = dot > 0 ? 1 : -1;
            if (side && side != current)
                throw std::invalid_argument("SPLIT_SURFACE_AMBIGUOUS");
            side = current;
        }
    };
    if (shape.ShapeType() == TopAbs_EDGE) {
        BRepAdaptor_Curve c(TopoDS::Edge(shape));
        gp_Pnt p;
        gp_Vec tangent;
        c.D1(c.FirstParameter(), p, tangent);
        record(p, tangent);
        c.D1(c.LastParameter(), p, tangent);
        record(p, -tangent);
    } else if (shape.ShapeType() == TopAbs_FACE) {
        const auto face = TopoDS::Face(shape.Oriented(TopAbs_FORWARD));
        BRepAdaptor_Surface original(face);
        for (TopExp_Explorer it(face, TopAbs_EDGE); it.More(); it.Next()) {
            const auto edge = TopoDS::Edge(it.Current());
            if (BRep_Tool::Degenerated(edge))
                continue;
            double a, b;
            auto pc = BRep_Tool::CurveOnSurface(edge, face, a, b);
            if (pc.IsNull())
                continue;
            const auto uv = pc->Value((a + b) * .5);
            gp_Pnt p;
            gp_Vec du, dv, tangent;
            original.D1(uv.X(), uv.Y(), p, du, dv);
            BRepAdaptor_Curve c(edge, face);
            gp_Pnt q;
            c.D1((a + b) * .5, q, tangent);
            if (edge.Orientation() == TopAbs_REVERSED)
                tangent.Reverse();
            record(p, du.Crossed(dv).Crossed(tangent));
        }
    }
    if (!side)
        throw std::invalid_argument("SPLIT_SURFACE_AMBIGUOUS");
    return side > 0 ? "POSITIVE" : "NEGATIVE";
}

// Name section patches from the common boundaries of the classified cells.
BodyOperationResult split_body_stage(const TopoDS_Shape& stock,
                                     const std::vector<NamedShape>& names,
                                     const ProfilePadSpec& spec,
                                     const std::vector<NamedShape>& sourceNames) {
    const auto& o = spec.neutral_origin;
    const auto& n = spec.neutral_normal;
    TopoDS_Shape anchor;
    if (!spec.selections.empty()) {
        const auto& pick = spec.selections.front();
        if (spec.selections.size() != 1)
            throw std::invalid_argument("SPLIT_COMPONENT_FACE_AMBIGUOUS");
        for (const auto& source : sourceNames) {
            if (!same_ref(source.ref, {pick.feature_id, pick.output_slot, pick.source_ids}))
                continue;
            if (!anchor.IsNull() || source.shape.ShapeType() != TopAbs_FACE)
                throw std::invalid_argument("SPLIT_COMPONENT_FACE_AMBIGUOUS");
            anchor = source.shape;
        }
        if (anchor.IsNull())
            throw std::invalid_argument("SPLIT_COMPONENT_FACE_REQUIRED");
    }
    const auto cutter=split_surface(spec);
    const auto plane=spec.split_surface?gp_Pln():gp_Pln(gp_Pnt(o.x,o.y,o.z),gp_Dir(n.x,n.y,n.z));
    const auto cells=detail::partition_solid(stock,plane,anchor,spec.generator=="SPLIT_BODY",spec.reversed,cutter.face);
    const auto& kept = spec.reversed ? cells.negative : cells.positive;
    const auto& other = spec.reversed ? cells.positive : cells.negative;
    auto mapped = map_named_history(names, cells.history, kept);
    TopTools_IndexedMapOfShape other_faces;
    TopExp::MapShapes(other, TopAbs_FACE, other_faces);
    std::vector<TopoDS_Shape> sections;
    for (TopExp_Explorer face(kept, TopAbs_FACE); face.More(); face.Next())
        if (other_faces.Contains(face.Current()))
            sections.push_back(face.Current());
    if (sections.empty())
        throw std::invalid_argument("SPLIT_SECTION_AMBIGUOUS");
    TopTools_IndexedDataMapOfShapeListOfShape neighbors;
    const bool nameBySource = !anchor.IsNull() || sections.size() > 1;
    std::unordered_map<TopoDS_Shape, std::vector<std::string>> wallSources;
    if (nameBySource) {
        TopExp::MapShapesAndUniqueAncestors(kept, TopAbs_EDGE, TopAbs_FACE, neighbors);
        for (const auto& wall : mapped) {
            if (wall.shape.ShapeType() != TopAbs_FACE)
                continue;
            wallSources[wall.shape.Oriented(TopAbs_FORWARD)].push_back(ref_key(wall.ref));
        }
    }
    std::vector<TopologyLineage> cuts;
    std::set<std::string> slots;
    for (const auto& section : sections) {
        std::string slot = "SPLIT_SECTION";
        if (nameBySource) {
            // Distinguish section patches by the named walls cut by the plane.
            TopTools_IndexedMapOfShape walls;
            for (TopExp_Explorer edge(section, TopAbs_EDGE); edge.More(); edge.Next())
                for (const auto& face : neighbors.FindFromKey(edge.Current()))
                    if (!face.IsSame(section))
                        walls.Add(face);
            std::set<std::string> sources;
            for (int i = 1; i <= walls.Extent(); ++i) {
                const auto found = wallSources.find(walls(i).Oriented(TopAbs_FORWARD));
                if (found == wallSources.end())
                    throw std::invalid_argument("SPLIT_SECTION_AMBIGUOUS");
                sources.insert(found->second.begin(), found->second.end());
            }
            if (sources.empty())
                throw std::invalid_argument("SPLIT_SECTION_AMBIGUOUS");
            std::string signature;
            for (const auto& source : sources)
                signature += std::to_string(source.size()) + "/" + source;
            slot += "/" + make_geometry_id(signature).substr(7);
        }
        if (!slots.insert(slot).second)
            throw std::invalid_argument("SPLIT_SECTION_AMBIGUOUS");
        if (spec.split_surface) {
            slot += "/" + make_geometry_id(ref_key(cutter.ref)).substr(7) +
                    (spec.reversed ? "/NEGATIVE" : "/POSITIVE");
            SemanticTopologyRef ref{
                spec.feature_id, slot, {cutter.ref.feature_id, cutter.ref.output_slot}};
            mapped.push_back({ref, section});
            cuts.push_back({{cutter.ref}, ref, TopologyLineageKind::generated, {}});
        } else
            mapped.push_back({{spec.feature_id, slot, {}}, section});
    }
    auto derived = complete_boolean_topology_naming(kept, mapped, spec.feature_id);
    derived.insert(derived.end(),cuts.begin(),cuts.end());
    return {kept, std::move(mapped), std::move(derived), {}, {}, true};
}

// Extend the walls of a prismatic seat to a datum or planar support. A
// different class of neighbour needs its own intersection/extension builder.
BodyOperationResult replace_seat_face(const TopoDS_Shape& stock,
                                      const std::vector<NamedShape>& names, const TopoDS_Face& face,
                                      const ProfilePadSpec& spec, ShapeFacts* facts) {
    BRepAdaptor_Surface seat(face);
    if (seat.GetType() != GeomAbs_Plane)
        throw std::invalid_argument("REPLACE_PLANAR_SEAT_REQUIRED");
    auto travel = seat.Plane().Axis().Direction();
    if (face.Orientation() == TopAbs_REVERSED)
        travel.Reverse();
    TopTools_IndexedDataMapOfShapeListOfShape adjacent;
    TopExp::MapShapesAndAncestors(stock, TopAbs_EDGE, TopAbs_FACE, adjacent);
    for (TopExp_Explorer it(face, TopAbs_EDGE); it.More(); it.Next()) {
        for (const auto& other : adjacent.FindFromKey(it.Current())) {
            if (other.IsSame(face))
                continue;
            BRepAdaptor_Surface wall(TopoDS::Face(other));
            if ((wall.GetType() == GeomAbs_Plane &&
                 wall.Plane().Axis().Direction().IsNormal(travel, Precision::Angular())) ||
                (wall.GetType() == GeomAbs_Cylinder &&
                 wall.Cylinder().Axis().Direction().IsParallel(travel, Precision::Angular())))
                continue;
            throw std::invalid_argument("REPLACE_PRISMATIC_WALLS_REQUIRED");
        }
    }
    const auto& o = spec.neutral_origin;
    const auto& n = spec.neutral_normal;
    const gp_Pln target(gp_Pnt(o.x, o.y, o.z), gp_Dir(n.x, n.y, n.z));
    const double projection = travel.Dot(target.Axis().Direction());
    if (std::abs(projection) < 1e-6)
        throw std::invalid_argument("REPLACE_TARGET_PARALLEL_TO_TRAVEL");
    gp_Trsf local;
    local.SetTransformation(target.Position());
    Bnd_Box box;
    BRepBndLib::AddOptimal(face.Moved(TopLoc_Location(local)), box, false, false);
    double x0, y0, z0, x1, y1, z1;
    box.Get(x0, y0, z0, x1, y1, z1);
    const double t0 = -z0 / projection, t1 = -z1 / projection;
    if (std::min(t0, t1) <= Precision::Confusion() && std::max(t0, t1) >= -Precision::Confusion())
        throw std::invalid_argument("REPLACE_TARGET_CROSSES_SEAT");
    const bool adding = t0 > 0;
    const auto prism =
        BRepPrimAPI_MakePrism(
            face, gp_Vec(travel) * ((adding ? 1 : -1) * (1 + std::max(std::abs(t0), std::abs(t1)))),
            true)
            .Shape();
    const auto support = BRepBuilderAPI_MakeFace(target).Face();
    const auto half = BRepPrimAPI_MakeHalfSpace(support, seat.Plane().Location()).Solid();
    BRepAlgoAPI_Common clip(prism, half);
    if (!clip.IsDone() || solid_count(clip.Shape()) != 1)
        throw std::invalid_argument("REPLACE_TOOL_INVALID");
    ToolBuild tool;
    tool.shape = clip.Shape();
    tool.feature_id = spec.feature_id;
    const auto& anchor = spec.selections.front();
    SemanticTopologyRef source{anchor.feature_id, anchor.output_slot, anchor.source_ids};
    tool.named = map_named_shapes({{source, support}}, clip, tool.shape);
    if (tool.named.size() != 1 || (!adding && has_material_difference(tool.shape, stock, facts)))
        throw std::invalid_argument("REPLACE_TARGET_OUTSIDE_STOCK");
    auto result = apply_body_operation(stock, names, tool, adding ? "ADD" : "REMOVE", false, facts);
    if (solid_count(result.shape) != solid_count(stock))
        throw std::invalid_argument("REPLACE_SOLID_COUNT_CHANGED");
    return result;
}

// Local modifiers use the exact upstream shape and semantic references. No
// saved local topology index, geometry search, or nearest-element recovery.
// Keep the face itself as the persisted design intent. Expand its current
// boundary only on the exact Body stage being evaluated.
std::vector<TopoDS_Shape> dressup_face_edges(const TopoDS_Shape& stock, const TopoDS_Face& face,
                                             const std::string& generator) {
    TopTools_IndexedDataMapOfShapeListOfShape adjacent;
    TopExp::MapShapesAndUniqueAncestors(stock, TopAbs_EDGE, TopAbs_FACE, adjacent);
    TopTools_IndexedMapOfShape seen;
    std::vector<TopoDS_Shape> result;
    for (TopExp_Explorer it(face, TopAbs_EDGE); it.More(); it.Next()) {
        const auto edge = TopoDS::Edge(it.Current());
        if (edge.Orientation() == TopAbs_INTERNAL || BRep_Tool::Degenerated(edge) ||
            BRep_Tool::IsClosed(edge, face) || seen.Contains(edge))
            continue;
        seen.Add(edge);
        const auto& pair = adjacent.FindFromKey(edge);
        if (pair.Extent() != 2)
            throw std::invalid_argument("MODIFIER_FACE_NON_MANIFOLD");
        if (BRepLib::ContinuityOfFaces(edge, TopoDS::Face(pair.First()), TopoDS::Face(pair.Last()),
                                       Precision::Angular()) >= GeomAbs_G1)
            continue;
        result.push_back(edge);
        if (result.size() > 128)
            throw std::invalid_argument("MODIFIER_FACE_EDGE_LIMIT");
    }
    if (result.empty())
        throw std::invalid_argument(generator + "_FACE_NO_BOUNDARY");
    return result;
}

// Work on real vertex incidence. Inward tangents at a shared endpoint must
// oppose each other, including when the two edge orientations are reversed.
gp_Vec inward_tangent(const TopoDS_Edge& edge, const TopoDS_Vertex& vertex) {
    const bool first = TopExp::FirstVertex(edge).IsSame(vertex);
    BRepAdaptor_Curve curve(edge);
    gp_Pnt point;
    gp_Vec tangent;
    curve.D1(first ? curve.FirstParameter() : curve.LastParameter(), point, tangent);
    if (tangent.SquareMagnitude() <= gp::Resolution())
        throw std::invalid_argument("EDGE_SCOPE_UNDEFINED_TANGENT");
    if (!first) tangent.Reverse();
    return tangent.Normalized();
}

std::vector<TopoDS_Shape> expand_dressup_edges(const TopoDS_Shape& stock, const TopoDS_Shape& seed,
                                               const std::string& scope) {
    if (scope == "OUTER" || scope == "INNER") {
        if (seed.ShapeType() != TopAbs_FACE) throw std::invalid_argument("EDGE_SCOPE_FACE_REQUIRED");
        const auto face = TopoDS::Face(seed);
        const auto outer = BRepTools::OuterWire(face);
        if (outer.IsNull()) throw std::invalid_argument("EDGE_SCOPE_NO_BOUNDARY");
        TopTools_IndexedMapOfShape boundary;
        TopExp::MapShapes(outer, TopAbs_EDGE, boundary);
        auto edges = dressup_face_edges(stock, face, "EDGE_SCOPE");
        edges.erase(std::remove_if(edges.begin(), edges.end(), [&](const auto& edge) {
            return boundary.Contains(edge) != (scope == "OUTER");
        }), edges.end());
        if (edges.empty()) throw std::invalid_argument("EDGE_SCOPE_NO_BOUNDARY");
        return edges;
    }
    if (seed.ShapeType()!=TopAbs_EDGE ||
        (scope!="TANGENT" && scope!="CONTINUOUS" && scope!="LOOP" && scope!="SIMILAR"))
        throw std::invalid_argument("EDGE_SCOPE_INVALID");
    TopTools_IndexedDataMapOfShapeListOfShape owners;
    TopExp::MapShapesAndUniqueAncestors(stock, TopAbs_EDGE, TopAbs_FACE, owners);
    const auto eligible = [&](const TopoDS_Edge& edge) {
        const auto& pair = owners.FindFromKey(edge);
        return pair.Extent()==2 && !BRep_Tool::Degenerated(edge) &&
            BRepLib::ContinuityOfFaces(edge, TopoDS::Face(pair.First()), TopoDS::Face(pair.Last()),
                                       Precision::Angular()) < GeomAbs_G1;
    };
    if (!eligible(TopoDS::Edge(seed))) throw std::invalid_argument("EDGE_SCOPE_INVALID_SEED");
    TopTools_IndexedMapOfShape seen;
    std::vector<TopoDS_Shape> result;
    const auto append = [&](const TopoDS_Shape& edge) {
        if (seen.Contains(edge)) return;
        if (result.size() >= 128) throw std::invalid_argument("MODIFIER_FACE_EDGE_LIMIT");
        seen.Add(edge);
        result.push_back(edge);
    };
    append(seed);
    if (scope=="SIMILAR") {
        const BRepAdaptor_Curve source(TopoDS::Edge(seed));
        if (source.GetType()!=GeomAbs_Line && source.GetType()!=GeomAbs_Circle)
            throw std::invalid_argument("EDGE_SCOPE_SIMILAR_UNSUPPORTED");
        for (int i=1; i<=owners.Extent(); ++i) {
            const auto edge = TopoDS::Edge(owners.FindKey(i));
            if (BRep_Tool::Degenerated(edge)) continue;
            const BRepAdaptor_Curve curve(edge);
            if (curve.GetType()!=source.GetType()) continue;
            const bool match = source.GetType()==GeomAbs_Line
                ? source.Line().Direction().IsParallel(curve.Line().Direction(), Precision::Angular())
                : std::abs(source.Circle().Radius()-curve.Circle().Radius()) <= Precision::Confusion();
            if (match && eligible(edge)) append(edge);
        }
        return result;
    }
    TopTools_IndexedDataMapOfShapeListOfShape incident;
    TopExp::MapShapesAndUniqueAncestors(stock, TopAbs_VERTEX, TopAbs_EDGE, incident);
    for (std::size_t i=0; i<result.size(); ++i) {
        const auto edge = TopoDS::Edge(result[i]);
        if (TopExp::FirstVertex(edge).IsSame(TopExp::LastVertex(edge))) continue;
        for (const auto& vertex : {TopExp::FirstVertex(edge),TopExp::LastVertex(edge)}) {
            TopoDS_Edge next;
            for (const auto& shape : incident.FindFromKey(vertex)) {
                const auto other = TopoDS::Edge(shape);
                if (other.IsSame(edge) || !eligible(other)) continue;
                if (scope=="TANGENT" && !inward_tangent(edge,vertex).IsOpposite(inward_tangent(other,vertex),1e-6))
                    continue;
                if (!next.IsNull() || TopExp::FirstVertex(other).IsSame(TopExp::LastVertex(other)))
                    throw std::invalid_argument("EDGE_SCOPE_BRANCH");
                next = other;
            }
            if (!next.IsNull()) append(next);
            else if (scope=="LOOP") throw std::invalid_argument("EDGE_SCOPE_OPEN");
        }
    }
    return result;
}

// OCCT can extend a contour beyond the passed edges. An explicit scope
// must not silently machine a member that the user excluded.
template<class Builder>
void check_edge_contours(Builder& builder, const TopoDS_Shape& stock, const TopTools_IndexedMapOfShape& allowed) {
    TopTools_IndexedMapOfShape all;
    TopExp::MapShapes(stock, TopAbs_EDGE, all);
    for (int i = 1; i <= all.Extent(); ++i)
        if (!allowed.Contains(all(i)) && builder.Contour(TopoDS::Edge(all(i))) > 0)
            throw std::invalid_argument("EDGE_SCOPE_CONTOUR_CONFLICT");
}

BodyOperationResult apply_local_modifier(const TopoDS_Shape& upstream,
                                         const std::vector<NamedShape>& upstream_named,
                                         const ProfilePadSpec& spec, ShapeFacts* facts = nullptr) {
    // Local OCCT builders can adjust their inputs. Immutable stage artifacts
    // must never be changed by preview, failure, or a later modifier.
    BRepBuilderAPI_Copy copy(upstream, Standard_True, Standard_False);
    const auto input = copy.Shape();
    const auto named = map_named_shapes(upstream_named, copy, input);
    if (spec.generator == "MERGE_FACES_BODY") {
        if (input.IsNull() || !spec.selections.empty())
            throw std::invalid_argument("MERGE_FACES_SCOPE_INVALID");
        return unify_faces(input, named, spec.feature_id, facts, false);
    }
    if (input.IsNull() || spec.selections.empty() || spec.selections.size() > 128)
        throw std::invalid_argument("INVALID_MODIFIER_INPUT");
    std::vector<TopoDS_Shape> selected;
    for (const auto& ref : spec.selections) {
        SemanticTopologyRef semantic{ref.feature_id, ref.output_slot, ref.source_ids};
        std::vector<TopoDS_Shape> matches;
        for (const auto& item : named)
            if (same_ref(item.ref, semantic))
                matches.push_back(item.shape);
        if (matches.size() != 1)
            throw std::invalid_argument("MODIFIER_SELECTION_MISSING_OR_AMBIGUOUS");
        const bool edge_modifier = spec.generator == "FILLET" || spec.generator == "CHAMFER";
        const auto type = matches.front().ShapeType();
        if (type != TopAbs_FACE && !(edge_modifier && type == TopAbs_EDGE))
            throw std::invalid_argument("MODIFIER_SELECTION_TYPE_MISMATCH");
        if (std::none_of(selected.begin(), selected.end(),
                         [&](const auto& shape) { return shape.IsSame(matches.front()); }))
            selected.push_back(matches.front());
    }
    // Bind to unique shapes in this input stage before any sorting, copying
    // or implicit tangent propagation changes the algorithm's input order.
    std::vector<std::pair<TopoDS_Shape,double>> overrides;
    const auto local_value = [&](const TopoDS_Shape& shape, double fallback) {
        for (const auto& [source, value] : overrides)
            if (source.IsSame(shape)) return value;
        return fallback;
    };
    for (const auto& local : spec.local_values) {
        const auto& ref = local.selection;
        const auto match = std::find_if(named.begin(), named.end(), [&](const auto& item) {
            return same_ref(item.ref, {ref.feature_id,ref.output_slot,ref.source_ids});
        });
        const bool edge = spec.generator=="FILLET" || spec.generator=="CHAMFER";
        const bool draft = spec.generator=="DRAFT";
        if ((!edge && !draft && (spec.generator!="SHELL" || spec.reversed)) ||
            spec.bounded_edge_set || !spec.chamfer_mode.empty() || !spec.secondary_fillet_edges.empty() ||
            spec.second_length!=0 || selected.size()!=spec.selections.size() ||
            match==named.end() || match->shape.ShapeType()!=(edge?TopAbs_EDGE:TopAbs_FACE) ||
            std::none_of(selected.begin(),selected.end(),[&](const auto& s){return s.IsSame(match->shape);}) ||
            local_value(match->shape,0)!=0 || !std::isfinite(local.value) ||
            (draft ? local.value==0 || std::abs(local.value)>=std::acos(0.) : local.value<=0))
            throw std::invalid_argument("MODIFIER_LOCAL_INVALID");
        overrides.emplace_back(match->shape,local.value);
    }
    if (!spec.fillet_stations.empty() && (spec.generator!="FILLET" || spec.second_length<=0 ||
            !spec.secondary_fillet_edges.empty() || spec.fillet_stations.size()>30))
        throw std::invalid_argument("FILLET_STATIONS_INVALID");
    if (spec.generator == "MERGE_FACES") {
        if (selected.size() < 2 || selected.size() != spec.selections.size())
            throw std::invalid_argument("MERGE_FACES_SCOPE_INVALID");
        return unify_faces(input, named, spec.feature_id, facts, false, selected);
    }
    const auto cutter=split_surface(spec);
    const auto finish = [&](auto& algorithm, const std::vector<NamedShape>* copied_sources =
                                                 nullptr) -> BodyOperationResult {
        if (!algorithm.IsDone())
            throw std::runtime_error("MODIFIER_ALGORITHM_FAILED:" + spec.generator);
        const auto result = algorithm.Shape();
        validate_body_solid_set(result, facts, upstream);
        std::vector<NamedShape> mapped;
        std::vector<TopologyLineage> derived;
        TopTools_IndexedMapOfShape members;
        TopExp::MapShapes(result, members);
        if (spec.generator == "SHELL") {
            Handle(BRepTools_History) continuation = new BRepTools_History();
            for (const auto& source : named)
                for (TopTools_ListIteratorOfListOfShape it(algorithm.Modified(source.shape));
                     it.More(); it.Next())
                    if (it.Value().ShapeType() == source.shape.ShapeType())
                        continuation->AddModified(source.shape, it.Value());
            mapped = map_named_history(named, continuation, result);
        } else
            mapped = map_named_shapes(named, algorithm, result);
        // A generated cross-type image can also be an existing boundary of a
        // retained face. Real typed continuation wins over generated support.
        TopTools_MapOfShape continuations;
        if (spec.generator == "SHELL")
            for (const auto& item : mapped)
                continuations.Add(item.shape);
        for (const auto& source : named) {
            const auto generated = algorithm.Generated(source.shape);
            for (TopTools_ListIteratorOfListOfShape it(generated); it.More(); it.Next()) {
                const auto& shape = it.Value();
                if ((shape.ShapeType() == source.shape.ShapeType() && spec.generator != "SHELL") ||
                    !members.Contains(shape) ||
                    (spec.generator == "SHELL" && continuations.Contains(shape)) ||
                    (shape.ShapeType() != TopAbs_FACE && shape.ShapeType() != TopAbs_EDGE &&
                     shape.ShapeType() != TopAbs_VERTEX))
                    continue;
                const auto key = make_geometry_id(ref_key(source.ref)).substr(7);
                SemanticTopologyRef ref{
                    spec.feature_id,
                    "MODIFIER_GENERATED/" + key + "/" +
                        std::to_string(static_cast<int>(persistent_topology_type(shape))),
                    {source.ref.feature_id, source.ref.output_slot}};
                mapped.push_back({ref, shape});
                derived.push_back({{source.ref}, ref, TopologyLineageKind::generated, {}});
            }
        }
        if (spec.generator == "SPLIT_FACE") {
            const auto plane=spec.split_surface?gp_Ax3():gp_Ax3(gp_Pnt(spec.neutral_origin.x, spec.neutral_origin.y, spec.neutral_origin.z),
                               gp_Dir(spec.neutral_normal.x, spec.neutral_normal.y, spec.neutral_normal.z));
            gp_Trsf local;
            local.SetTransformation(plane);
            // Distinguish descendants by the chosen plane's semantic side. A
            // second region on the same side needs another stable discriminator.
            std::vector<NamedShape> unique;
            for (const auto& item : mapped)
                if (std::none_of(unique.begin(), unique.end(), [&](const auto& seen) {
                    return same_ref(item.ref, seen.ref) && item.shape.IsSame(seen.shape);
                })) unique.push_back(item);
            mapped = std::move(unique);
            for (const auto& source : named) {
                std::vector<NamedShape*> images;
                for (auto& item : mapped)
                    if (same_ref(item.ref, source.ref)) images.push_back(&item);
                if (images.size() < 2) continue;
                std::set<std::string> sides;
                for (auto* item : images) {
                    if (spec.split_surface) {
                        const auto side = split_image_side(item->shape, cutter.face);
                        if (!sides.insert(side).second)
                            throw std::invalid_argument("SPLIT_SURFACE_AMBIGUOUS");
                        item->ref = {
                            spec.feature_id,
                            "SURFACE_SPLIT/" +
                                make_geometry_id(ref_key(source.ref) + "/" + ref_key(cutter.ref))
                                    .substr(7) +
                                "/" + side,
                            {source.ref.feature_id, source.ref.output_slot, cutter.ref.feature_id,
                             cutter.ref.output_slot}};
                        derived.push_back(
                            {{source.ref, cutter.ref}, item->ref, TopologyLineageKind::split, {}});
                        continue;
                    }
                    Bnd_Box box;
                    BRepBndLib::AddOptimal(item->shape.Moved(TopLoc_Location(local)), box, false, false);
                    const auto tolerance = Precision::Confusion() * 4;
                    const auto side = box.CornerMin().Z() >= -tolerance ? "POSITIVE"
                                    : box.CornerMax().Z() <= tolerance ? "NEGATIVE" : "";
                    if (!*side || !sides.insert(side).second)
                        throw std::invalid_argument("SPLIT_FACE_AMBIGUOUS_REGIONS:" + source.ref.output_slot);
                    item->ref = {spec.feature_id, "PLANE_SPLIT/" + make_geometry_id(ref_key(source.ref)).substr(7)
                                 + "/" + side, {source.ref.feature_id, source.ref.output_slot}};
                    derived.push_back({{source.ref}, item->ref, TopologyLineageKind::split, {}});
                }
            }
        }
        std::vector<TopologyLineage> closure;
        try {
            closure = complete_boolean_topology_naming(result, mapped, spec.feature_id);
        } catch (const std::exception& error) {
            throw std::runtime_error(spec.generator + ":" + error.what());
        }
        derived.insert(derived.end(), closure.begin(), closure.end());
        BodyOperationResult output{result, std::move(mapped), std::move(derived), {}, {}, true};
        for (const auto& source : copied_sources ? *copied_sources : named)
            if (members.Contains(source.shape))
                output.unchanged.push_back(source);
        return output;
    };
    if (spec.generator == "DELETE_FACE") {
        BRepAlgoAPI_Defeaturing heal;
        heal.SetShape(input);
        heal.SetRunParallel(false);
        heal.SetToFillHistory(true);
        for (const auto& face : selected)
            heal.AddFaceToRemove(face);
        heal.Build();
        if (!heal.IsDone() || heal.HasErrors() || heal.HasWarnings() ||
            solid_count(heal.Shape()) != solid_count(input))
            throw std::invalid_argument("DELETE_FACE_HEAL_FAILED");
        for (const auto& face : selected)
            if (!heal.IsDeleted(face))
                throw std::invalid_argument("DELETE_FACE_HEAL_FAILED");
        return finish(heal);
    }
    if (spec.generator == "REPLACE_FACE") {
        if (selected.size() != 1)
            throw std::invalid_argument("REPLACE_SINGLE_FACE_REQUIRED");
        return replace_seat_face(input, named, TopoDS::Face(selected.front()), spec, facts);
    }
    if (spec.generator == "FILLET") {
        validate_positive(spec.pad_length, "fillet radius");
        if (std::any_of(selected.begin(), selected.end(), [](const auto& s) { return s.ShapeType()==TopAbs_FACE; })) {
            if (spec.second_length != 0) throw std::invalid_argument("FILLET_VARIABLE_SINGLE_OPEN_EDGE_REQUIRED");
            if (selected.size() != 1) throw std::invalid_argument("FILLET_SELECTION_INVALID");
            selected = dressup_face_edges(input, TopoDS::Face(selected.front()), spec.generator);
        }
        // A selection is a set; construction and history must not depend on
        // the order in which the user picked its members.
        const auto semantic_key = [&](const TopoDS_Shape& shape) {
            const auto source = std::find_if(named.begin(), named.end(), [&](const auto& item) { return item.shape.IsSame(shape); });
            if (source == named.end()) throw std::runtime_error("FILLET_HISTORY_SOURCE_MISSING");
            return ref_key(source->ref);
        };
        std::sort(selected.begin(), selected.end(), [&](const auto& a, const auto& b) { return semantic_key(a) < semantic_key(b); });
        const bool grouped = !spec.secondary_fillet_edges.empty();
        std::vector<TopoDS_Shape> secondary;
        const auto is_secondary = [&](const TopoDS_Shape& edge) {
            return std::any_of(secondary.begin(), secondary.end(),
                               [&](const auto& item) { return item.IsSame(edge); });
        };
        if (grouped) {
            validate_positive(spec.second_length, "second group fillet radius");
            if (selected.size() != spec.selections.size() ||
                spec.secondary_fillet_edges.size() >= selected.size())
                throw std::invalid_argument("FILLET_GROUP_INVALID");
            for (const auto& ref : spec.secondary_fillet_edges) {
                const SemanticTopologyRef key{ref.feature_id, ref.output_slot, ref.source_ids};
                const auto match = std::find_if(named.begin(), named.end(),
                    [&](const auto& item) { return same_ref(item.ref, key); });
                if (match == named.end() || is_secondary(match->shape) ||
                    std::none_of(selected.begin(), selected.end(),
                        [&](const auto& item) { return item.IsSame(match->shape); }))
                    throw std::invalid_argument("FILLET_GROUP_INVALID");
                secondary.push_back(match->shape);
            }
        }
        const bool variable = !grouped && spec.second_length != 0;
        if (variable) {
            validate_positive(spec.second_length, "fillet midpoint radius");
            if (selected.size() != 1 || BRep_Tool::IsClosed(selected.front()))
                throw std::invalid_argument("FILLET_VARIABLE_SINGLE_OPEN_EDGE_REQUIRED");
        }
        if (!variable && !grouped && overrides.empty())
            try {
                auto corner = planar_bevel_corner_fillets(input, selected, spec.pad_length);
                if (corner.IsDone())
                    return finish(corner);
            } catch (const std::invalid_argument& e) {
                if (std::string(e.what()) != "FILLET_RADIUS_EXCEEDS_SUPPORT")
                    throw;
            }
        BRepBuilderAPI_Copy attempt(input, Standard_True, Standard_False);
        BRepFilletAPI_MakeFillet algorithm(attempt.Shape());
        TopTools_IndexedMapOfShape permitted;
        std::map<int, double> contour_groups;
        for (const auto& shape : selected) {
            auto edge = TopoDS::Edge(attempt.ModifiedShape(shape));
            if (spec.bounded_edge_set) permitted.Add(edge);
            if (variable) {
                TColgp_Array1OfPnt2d law(1, 3 + static_cast<int>(spec.fillet_stations.size()));
                int index = 1;
                law.SetValue(index++, {0, spec.pad_length});
                double previous = 0;
                for (const auto& station : spec.fillet_stations) {
                    if (!(station.position>previous && station.position<1 && station.position!=.5))
                        throw std::invalid_argument("FILLET_STATIONS_INVALID");
                    validate_positive(station.radius,"fillet station radius");
                    if (previous<.5 && station.position>.5) law.SetValue(index++, {.5,spec.second_length});
                    law.SetValue(index++, {station.position,station.radius});
                    previous = station.position;
                }
                if (previous<.5) law.SetValue(index++, {.5,spec.second_length});
                law.SetValue(index, {1, spec.pad_length});
                algorithm.Add(law, edge);
                if (algorithm.NbContours() != 1 || algorithm.NbEdges(1) != 1)
                    throw std::invalid_argument("FILLET_VARIABLE_SINGLE_OPEN_EDGE_REQUIRED");
            } else if (grouped || !overrides.empty()) {
                const double radius = local_value(shape, is_secondary(shape) ? spec.second_length : spec.pad_length);
                if (!algorithm.Contour(edge))
                    algorithm.Add(radius, edge);
                const auto contour = algorithm.Contour(edge);
                if (!contour)
                    throw std::invalid_argument("FILLET_GROUP_INVALID");
                const auto [entry, inserted] = contour_groups.emplace(contour, radius);
                if (!inserted && entry->second != radius)
                    throw std::invalid_argument("FILLET_GROUP_CONTOUR_CONFLICT");
            } else if (!algorithm.Contour(edge))
                algorithm.Add(spec.pad_length, edge);
        }
        if (spec.bounded_edge_set) check_edge_contours(algorithm, attempt.Shape(), permitted);
        const auto started = std::chrono::steady_clock::now();
        algorithm.Build();
        std::clog << "fillet stage=generic done=" << algorithm.IsDone() << " ms="
                  << std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() -
                                                               started)
                         .count()
                  << '\n';
        if (algorithm.IsDone()) {
            ComposedModifier composed{algorithm.Shape(), new BRepTools_History()};
            TopTools_ListOfShape original;
            original.Append(input);
            composed.history->Merge(original, attempt);
            composed.history->Merge(detail::fillet_history(attempt.Shape(), algorithm));
            // OCCT history composition drops Generated relations when the
            // intermediate edge is also deleted. Preserve the algorithm's
            // actual generation relation across the isolation copy explicitly.
            for (const auto& source : named) {
                const auto copiedSource = attempt.ModifiedShape(source.shape);
                for (TopTools_ListIteratorOfListOfShape it(algorithm.Generated(copiedSource)); it.More(); it.Next()) {
                    if (!composed.history->Generated(source.shape).Contains(it.Value()))
                        composed.history->AddGenerated(source.shape, it.Value());
                }
            }
            const auto copied_sources = map_named_shapes(named, attempt, attempt.Shape());
            return finish(composed, &copied_sources);
        }
        // Single-radius recovery would discard the second group.
        if (grouped || !overrides.empty()) throw std::invalid_argument("FILLET_GROUP_BUILD_FAILED");
        if (variable) throw std::invalid_argument("FILLET_VARIABLE_BUILD_FAILED");
        for (int i = 1; i <= algorithm.NbFaultyContours(); ++i)
            std::clog << "fillet stage=generic contour_status="
                      << algorithm.StripeStatus(algorithm.FaultyContour(i)) << '\n';
        const Handle(Message_ProgressIndicator) progress =
            new PartProgress(facts ? facts->cancelled : std::function<bool()>{});
        auto rebuilt = detail::rebuild_fillet_boundary(input, selected, spec.pad_length, progress->Start());
        if (facts) facts->check();
        if (rebuilt.IsDone()) {
            auto output = finish(rebuilt);
            output.diagnostics = rebuilt.diagnostics;
            return output;
        }
        // Simultaneous corner patches can fail on partially selected chamfered
        // contours. Build the exact requested fillets in deterministic semantic
        // order, transporting each edge only through real OCCT history.
        std::vector<std::pair<std::string, TopoDS_Shape>> ordered;
        for (const auto& shape : selected) {
            const auto source = std::find_if(named.begin(), named.end(), [&](const auto& item) { return item.shape.IsSame(shape); });
            if (source == named.end()) throw std::runtime_error("FILLET_HISTORY_SOURCE_MISSING");
            ordered.emplace_back(ref_key(source->ref), shape);
        }
        std::sort(ordered.begin(), ordered.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
        const auto build_sequential = [&](bool reverse) {
            ComposedModifier sequential{input, new BRepTools_History()};
            std::vector<bool> covered(ordered.size(), false);
            for (size_t position = 0; position < ordered.size(); ++position) {
                const size_t index = reverse ? ordered.size()-1-position : position;
                if (covered[index]) continue;
                const auto& entry = ordered[index];
                TopTools_IndexedMapOfShape members;
                TopExp::MapShapes(sequential.shape, TopAbs_EDGE, members);
                const auto current_edges = [&](const TopoDS_Shape& original) {
                    TopTools_ListOfShape current = sequential.history->Modified(original);
                    if (members.Contains(original)) current.Append(original);
                    return current;
                };
                const auto current = current_edges(entry.second);
                TopTools_MapOfShape unique;
                BRepFilletAPI_MakeFillet step(sequential.shape);
                for (TopTools_ListIteratorOfListOfShape it(current); it.More(); it.Next()) {
                    if (it.Value().ShapeType() == TopAbs_EDGE && members.Contains(it.Value()) && unique.Add(it.Value()))
                        step.Add(spec.pad_length, TopoDS::Edge(it.Value()));
                }
                if (unique.IsEmpty()) {
                    // An adjacent same-radius blend can consume a short
                    // requested edge completely. OCCT deletion is evidence of
                    // that event; there is no surviving edge to round again.
                    if (sequential.history->IsRemoved(entry.second)) continue;
                    throw std::runtime_error("FILLET_HISTORY_EDGE_MISSING");
                }
                // A previous contour can propagate over several requested
                // edges once its neighbors become tangent. Do not fillet an
                // already treated contour for a second time.
                for (size_t candidate = 0; candidate < ordered.size(); ++candidate) {
                    bool found = false, all = true;
                    const auto descendants = current_edges(ordered[candidate].second);
                    for (TopTools_ListIteratorOfListOfShape it(descendants); it.More(); it.Next()) {
                        if (it.Value().ShapeType() != TopAbs_EDGE || !members.Contains(it.Value())) continue;
                        found = true;
                        if (step.Contour(TopoDS::Edge(it.Value())) == 0) all = false;
                    }
                    if (found && all) covered[candidate] = true;
                }
                step.Build();
                if (!step.IsDone()) throw std::runtime_error("MODIFIER_ALGORITHM_FAILED:FILLET:SEQUENTIAL");
                validate_body_solid_set(step.Shape());
                sequential.history->Merge(detail::fillet_history(sequential.shape, step));
                sequential.shape = step.Shape();
            }
            return sequential;
        };
        ComposedModifier sequential;
        try { sequential = build_sequential(false); }
        catch (const std::exception&) { sequential = build_sequential(true); }
        auto result = finish(sequential);
        result.diagnostics.push_back("FILLET_SEQUENTIAL_HISTORY");
        return result;
    }
    if (spec.generator == "CHAMFER") {
        validate_positive(spec.pad_length, "chamfer distance");
        BRepFilletAPI_MakeChamfer algorithm(input);
        TopTools_IndexedMapOfShape edges;
        const bool whole_face = selected.size() == 1 && selected.front().ShapeType() == TopAbs_FACE;
        if (whole_face) {
            for (const auto& edge : dressup_face_edges(input, TopoDS::Face(selected.front()), spec.generator))
                edges.Add(edge);
        } else
            for (const auto& shape : selected)
                if (shape.ShapeType() == TopAbs_EDGE)
                    edges.Add(shape);
        if (spec.chamfer_mode.empty()) {
            if (!whole_face && edges.Extent() != static_cast<int>(selected.size()))
                throw std::invalid_argument("CHAMFER_SELECTION_INVALID");
            std::map<int,double> distances;
            for (int i = 1; i <= edges.Extent(); ++i) {
                const auto edge = TopoDS::Edge(edges(i));
                const auto distance = local_value(edge,spec.pad_length);
                if (!algorithm.Contour(edge)) algorithm.Add(distance,edge);
                if (!overrides.empty()) {
                    const int contour = algorithm.Contour(edge);
                    const auto [entry,inserted] = distances.emplace(contour,distance);
                    if (!contour || (!inserted && entry->second!=distance))
                        throw std::invalid_argument("CHAMFER_CONTOUR_CONFLICT");
                }
            }
        } else {
            if (spec.chamfer_mode != "TWO_DISTANCES" && spec.chamfer_mode != "DISTANCE_ANGLE")
                throw std::invalid_argument("CHAMFER_MODE_INVALID");
            if (spec.chamfer_mode == "TWO_DISTANCES")
                validate_positive(spec.second_length, "second chamfer distance");
            else if (!(spec.revolve_angle > 0 && spec.revolve_angle < 1.5707963267948966))
                throw std::invalid_argument("CHAMFER_ANGLE_INVALID");
            TopoDS_Face support;
            for (const auto& shape : selected)
                if (shape.ShapeType() == TopAbs_FACE) {
                    if (!support.IsNull())
                        throw std::invalid_argument("CHAMFER_REFERENCE_FACE_REQUIRED");
                    support = TopoDS::Face(shape);
                }
            if (support.IsNull() || edges.IsEmpty())
                throw std::invalid_argument("CHAMFER_REFERENCE_FACE_REQUIRED");
            TopTools_IndexedMapOfShape boundary;
            TopExp::MapShapes(support, TopAbs_EDGE, boundary);
            for (int i = 1; i <= edges.Extent(); ++i) {
                const auto& shape = edges(i);
                if (!boundary.Contains(shape))
                    throw std::invalid_argument("CHAMFER_EDGE_OUTSIDE_REFERENCE_FACE");
                if (algorithm.Contour(TopoDS::Edge(shape)))
                    continue;
                if (spec.chamfer_mode == "TWO_DISTANCES")
                    algorithm.Add(spec.pad_length, spec.second_length, TopoDS::Edge(shape),
                                  support);
                else
                    algorithm.AddDA(spec.pad_length, spec.revolve_angle, TopoDS::Edge(shape),
                                    support);
            }
        }
        if (spec.bounded_edge_set) check_edge_contours(algorithm, input, edges);
        algorithm.Build();
        return finish(algorithm);
    }
    if (spec.generator == "SPLIT_FACE") {
        const auto plane=spec.split_surface?gp_Pln():gp_Pln(gp_Pnt(spec.neutral_origin.x, spec.neutral_origin.y, spec.neutral_origin.z),
                           gp_Dir(spec.neutral_normal.x, spec.neutral_normal.y, spec.neutral_normal.z));
        BRepFeat_SplitShape split(input);
        for (const auto& shape : selected) {
            const auto face = TopoDS::Face(shape);
            TopoDS_Shape tool=cutter.face;
            if(!spec.split_surface)tool=BRepBuilderAPI_MakeFace(plane).Face();
            BRepAlgoAPI_Section section(face, tool, false);
            section.ComputePCurveOn1(true);
            section.Build();
            if (!section.IsDone() || section.HasErrors())
                throw std::runtime_error("SPLIT_FACE_SECTION_FAILED");
            TopTools_IndexedMapOfShape edges;
            TopExp::MapShapes(section.Shape(), TopAbs_EDGE, edges);
            if (edges.IsEmpty()) throw std::invalid_argument("SPLIT_FACE_PLANE_MISSES_FACE");
            for (int i = 1; i <= edges.Extent(); ++i) split.Add(TopoDS::Edge(edges(i)), face);
        }
        split.Build();
        if (!split.IsDone()) throw std::runtime_error("SPLIT_FACE_FAILED");
        for (const auto& face : selected)
            if (split.Modified(face).Extent() < 2)
                throw std::invalid_argument("SPLIT_FACE_PLANE_MISSES_FACE");
        if (solid_count(split.Shape()) != solid_count(input))
            throw std::runtime_error("SPLIT_FACE_SOLID_COUNT_CHANGED");
        return finish(split);
    }
    if (spec.generator == "DRAFT") {
        validate_positive(spec.revolve_angle, "draft angle");
        if (spec.revolve_angle >= 1.5707963267948966)
            throw std::invalid_argument("INVALID_DRAFT_ANGLE");
        gp_Dir normal(spec.neutral_normal.x, spec.neutral_normal.y, spec.neutral_normal.z);
        gp_Pln neutral(gp_Pnt(spec.neutral_origin.x, spec.neutral_origin.y, spec.neutral_origin.z),
                       normal);
        gp_Dir pull = normal;
        const auto& v = spec.draft_pull_direction;
        if (v.x != 0 || v.y != 0 || v.z != 0) {
            pull = gp_Dir(v.x, v.y, v.z);
            if (std::abs(pull.Dot(normal)) <= Precision::Angular())
                throw std::invalid_argument("DRAFT_PULL_PARALLEL_TO_PLANE");
        }
        BRepOffsetAPI_DraftAngle algorithm(input);
        for (const auto& shape : selected) {
            algorithm.Add(TopoDS::Face(shape), pull,
                          (spec.reversed ? -1 : 1) * local_value(shape,spec.revolve_angle), neutral);
            if (!algorithm.AddDone())
                throw std::invalid_argument("DRAFT_FACE_FAILED");
        }
        algorithm.Build();
        return finish(algorithm);
    }
    if (spec.generator == "SHELL") {
        validate_positive(spec.pad_length, "shell thickness");
        selected.erase(std::remove_if(selected.begin(),selected.end(),
            [&](const auto& face){return local_value(face,0)>0;}),selected.end());
        if (selected.empty()) throw std::invalid_argument("SHELL_OPENING_REQUIRED");
        const double toleranceLimit = std::max(1e-5, shell_input_tolerance(input) * 1.01);
        const auto removed_material_witness = [&](const TopoDS_Shape& shape) {
            TopExp_Explorer sourceSolid(input,TopAbs_SOLID),resultSolid(shape,TopAbs_SOLID);
            if(!sourceSolid.More()||!resultSolid.More())return false;
            BRepClass3d_SolidClassifier original(sourceSolid.Current()),remaining(resultSolid.Current());
            for(const auto& closing:selected) {
                if(facts)facts->check();
                if(detail::visit_face_interior(TopoDS::Face(closing),[&](const gp_Pnt& point,const gp_Vec& normal) {
                    for(const double factor:{.25,.5,1.,2.})for(const double sign:{-1.,1.}) {
                        const auto sample=point.Translated(normal*(sign*factor*spec.pad_length));
                        original.Perform(sample,toleranceLimit);if(original.State()!=TopAbs_IN)continue;
                        remaining.Perform(sample,toleranceLimit);if(remaining.State()==TopAbs_OUT)return true;
                    }
                    return false;
                }))return true;
            }
            return false;
        };
        const auto check_inward_material = [&](const TopoDS_Shape& result) {
            if (spec.reversed) return;
            if (!removed_material_witness(result))
                throw std::runtime_error("SHELL_INVALID_INTERIOR");
            if (has_material_difference(result, input, facts, toleranceLimit))
                throw std::runtime_error("SHELL_MATERIAL_OUTSIDE_INPUT");
        };
        if (!spec.reversed) {
            try {
                auto planar = convex_planar_shell(input, selected, spec.pad_length, local_value);
                auto result = finish(planar);
                // A strict material-removal witness rejects unchanged/full
                // results without deriving global mass as a validity proxy.
                if (!removed_material_witness(result.shape))
                    throw std::invalid_argument("SHELL_THICKNESS_EXCEEDS_INTERIOR");
                if (has_material_difference(result.shape, input, facts, toleranceLimit))
                    throw std::runtime_error("SHELL_MATERIAL_OUTSIDE_INPUT");
                result.diagnostics.push_back("SHELL_CONVEX_PLANAR_OFFSET_HISTORY");
                return result;
            } catch (const std::invalid_argument& error) {
                const std::string code = error.what();
                if (!overrides.empty()) throw std::invalid_argument("SHELL_LOCAL_REQUIRES_CONVEX_PLANAR");
                if (code != "SHELL_PLANAR_FALLBACK_UNSUPPORTED" && code != "SHELL_PLANAR_FALLBACK_NONCONVEX") throw;
            }
        }
        std::string failure;
        const auto attempt = [&](auto build, bool clippedToInput = false) -> std::optional<BodyOperationResult> {
            try {
                BRepBuilderAPI_Copy attemptCopy(input, Standard_True, Standard_False);
                std::vector<TopoDS_Shape> closing;
                for (const auto& face : selected) closing.push_back(attemptCopy.ModifiedShape(face));
                auto candidate = build(attemptCopy.Shape(), closing);
                // Validate the final trimmed/healed candidate. Coincident
                // Boolean cells are reclassified against both original operands.
                if (clippedToInput) prune_shell_internal_traces(candidate, toleranceLimit, false);
                else verify_shell_offset(candidate, toleranceLimit);
                if (solid_count(candidate.shape) != solid_count(input)) throw std::runtime_error("SHELL_DISCONNECTED_WALLS");
                check_inward_material(candidate.shape);
                TopTools_ListOfShape source; source.Append(input);
                Handle(BRepTools_History) history = new BRepTools_History(source, attemptCopy);
                history->Merge(detail::shell_result_history(attemptCopy.Shape(), candidate.shape, candidate.history));
                candidate.history = history;
                return finish(candidate);
            } catch (const Standard_Failure& error) {
                failure += std::string("[") + (error.GetMessageString() ? error.GetMessageString() : "SHELL_OFFSET_FAILED") + "]";
            } catch (const std::exception& error) {
                failure += std::string("[") + error.what() + "]";
            }
            return std::nullopt;
        };
        for (auto join : {GeomAbs_Intersection, GeomAbs_Arc}) {
            auto result = attempt([&](const TopoDS_Shape& shape, const std::vector<TopoDS_Shape>& closing) {
                TopTools_ListOfShape faces; for (const auto& face : closing) faces.Append(face);
                BRepOffsetAPI_MakeThickSolid algorithm;
                algorithm.MakeThickSolidByJoin(shape, faces, spec.reversed ? spec.pad_length : -spec.pad_length,
                    1e-7, BRepOffset_Skin, Standard_False, Standard_False, join);
                if (!algorithm.IsDone()) throw std::runtime_error("SHELL_OFFSET_FAILED:" + std::to_string(static_cast<int>(algorithm.MakeOffset().Error())));
                return ComposedModifier{algorithm.Shape(), shell_offset_history(shape, algorithm)};
            });
            if (result) return *result;
        }
        if (!spec.reversed) {
            if (detail::has_ruled_wall_ring(input, selected)) {
                auto result = attempt([&](const auto& shape, const auto& closing) {
                    const auto check = [&] {
                        if (facts)
                            facts->check();
                    };
                    auto wall = detail::inward_ruled_shell(shape, closing, spec.pad_length,
                                                           toleranceLimit, check);
                    return ComposedModifier{wall.shape, wall.history};
                });
                if (result)
                    return *result;
            }
            auto result = attempt([&](const auto& shape, const auto& closing) {
                return simple_open_shell(shape, closing, spec.pad_length, toleranceLimit);
            });
            if (result)
                return *result;
            result = attempt([&](const auto& shape, const auto& closing) { return inward_face_shell(shape, closing, spec.pad_length, toleranceLimit); }, true);
            if (result) return *result;
            for(const double scale:{10.,1.}) for(const double angle:{1.2,-1.2,.7,1.5}) {
                result = attempt([&](const auto& shape, const auto& closing) {
                    return sequential_inward_face_shell(shape,closing,spec.pad_length,toleranceLimit,angle,scale);
                });
                if(result)return *result;
            }
        }
        throw std::runtime_error("MODIFIER_ALGORITHM_FAILED:SHELL:" + failure);
    }
    throw std::invalid_argument("UNSUPPORTED_LOCAL_MODIFIER");
}

// Some STEP writers split a cylindrical thread band into neighboring faces
// whose individual wires wind once around the periodic surface. The 3D wires
// close, but their UV boundaries do not. Join only two such invalid faces with
// matching parameter frames and exactly one shared edge. No new material,
// boundary curves or approximate replacement surfaces are introduced.
using PatternRecipe = std::vector<const ProfilePadSpec*>;

ToolBuild replay_modified_member(const PatternRecipe& recipe, ProfilePadSpec definition,
                                 const ProfilePadSpec& pattern, const PatternPlacement& member,
                                 const TopoDS_Shape& stock, const std::vector<NamedShape>& stock_names,
                                 const PartRuntimeOptions& runtime, ShapeFacts& facts) {
    ToolBuild base;
    base.shape = stock;
    base.named = stock_names;
    base = private_stage(base);
    // The target may contain the seed itself. Only the replayed version can
    // supply a member-local pick. External supporting faces keep their names.
    std::set<std::string> owners;
    for (const auto* stage : recipe) owners.insert(stage->feature_id);
    for (auto& entry : base.named) {
        if (owners.count(entry.ref.feature_id))
            entry.ref.feature_id = definition.feature_id + "/stock/" + entry.ref.feature_id;
    }
    definition.feature_id = recipe.front()->feature_id;
    auto generator = build_generator_tool(definition, base.shape, base.named, &runtime);
    auto branch = apply_body_operation(base.shape, base.named, generator, pattern.body_operation, false, &facts);
    std::set<std::string> produced{definition.feature_id};
    for (size_t i = 1; i < recipe.size(); ++i) {
        facts.check();
        const auto& modifier = *recipe[i];
        for (const auto& pick : modifier.selections) {
            if (produced.count(pick.feature_id)) continue;
            // Asymmetric chamfers may refer to a fixed common support face.
            const bool support = modifier.generator == "CHAMFER" && !modifier.chamfer_mode.empty() &&
                modifier.selections.size() > 1 &&
                std::any_of(branch.named.begin(), branch.named.end(), [&](const auto& entry) {
                    return entry.shape.ShapeType() == TopAbs_FACE &&
                        same_ref(entry.ref, {pick.feature_id, pick.output_slot, pick.source_ids});
                });
            if (!support) throw std::invalid_argument("PATTERN_MODIFIER_EXTERNAL_SELECTION:" + modifier.feature_id);
        }
        ++facts.stats->modifier_calls;
        try {
            branch = apply_local_modifier(branch.shape, branch.named, modifier, &facts);
        } catch (const std::exception& e) {
            facts.check();
            throw std::invalid_argument(modifier.feature_id + ":" + e.what());
        }
        produced.insert(modifier.feature_id);
    }
    ToolBuild end;
    end.shape = branch.shape;
    end.named = std::move(branch.named);
    end.feature_id = recipe.back()->feature_id;
    auto delta = material_range_tool(base, end, pattern.body_operation, definition.feature_id);
    ToolBuild result;
    result.shape = delta.shape;
    result.feature_id = pattern.feature_id;
    result.private_boolean = true;
    const auto prefix = "MEMBER/" + std::to_string(member.slot) + "/";
    for (const auto& entry : delta.named) {
        auto slot = prefix + make_geometry_id(end.feature_id + "/" + ref_key(entry.ref));
        append_generated(result, entry.ref, {pattern.feature_id, slot, entry.ref.source_ids}, entry.shape);
    }
    return result;
}

TopoDS_Shape repair_split_cylindrical_faces(const TopoDS_Shape& shape) {
    TopTools_MapOfShape candidates, consumed;
    BRepCheck_Analyzer analysis(shape);
    for (TopExp_Explorer faces(shape, TopAbs_FACE); faces.More(); faces.Next()) {
        const auto face = TopoDS::Face(faces.Current());
        if (analysis.IsValid(face) || BRepAdaptor_Surface(face).GetType() != GeomAbs_Cylinder) continue;
        TopExp_Explorer wires(face, TopAbs_WIRE);
        if (!wires.More()) continue;
        const auto wire = TopoDS::Wire(wires.Current());
        wires.Next();
        if (wires.More()) continue;
        BRepCheck_Wire check(wire);
        if (check.Closed() == BRepCheck_NoError && check.Closed2d(face) == BRepCheck_NotClosed)
            candidates.Add(face);
    }
    Handle(ShapeBuild_ReShape) replacements = new ShapeBuild_ReShape;
    TopTools_IndexedDataMapOfShapeListOfShape adjacency;
    TopExp::MapShapesAndAncestors(shape, TopAbs_EDGE, TopAbs_FACE, adjacency);
    for (int index = 1; index <= adjacency.Extent(); ++index) {
        const auto& neighbors = adjacency(index);
        if (neighbors.Extent() != 2) continue;
        auto first = TopoDS::Face(neighbors.First()), second = TopoDS::Face(neighbors.Last());
        if (first.IsSame(second) || !candidates.Contains(first) || !candidates.Contains(second) ||
            consumed.Contains(first) || consumed.Contains(second) || first.Orientation() != second.Orientation()) continue;
        const auto a = BRepAdaptor_Surface(first).Cylinder(), b = BRepAdaptor_Surface(second).Cylinder();
        // Numerical equality of the full frame is needed to reuse UV curves;
        // merely coaxial or approximately coincident cylinders are insufficient.
        if (a.Location().Distance(b.Location()) > 1e-9 || std::abs(a.Radius() - b.Radius()) > 1e-9 ||
            (a.Axis().Direction().XYZ() - b.Axis().Direction().XYZ()).Modulus() > 1e-12 ||
            (a.Position().XDirection().XYZ() - b.Position().XDirection().XYZ()).Modulus() > 1e-12 ||
            (a.Position().YDirection().XYZ() - b.Position().YDirection().XYZ()).Modulus() > 1e-12) continue;
        TopTools_IndexedMapOfShape firstEdges, secondEdges;
        TopExp::MapShapes(first, TopAbs_EDGE, firstEdges);
        TopExp::MapShapes(second, TopAbs_EDGE, secondEdges);
        int shared = 0;
        for (int edge = 1; edge <= firstEdges.Extent(); ++edge)
            if (secondEdges.Contains(firstEdges(edge))) ++shared;
        if (shared != 1) continue;
        const auto orientation = first.Orientation();
        first.Orientation(TopAbs_FORWARD);
        second.Orientation(TopAbs_FORWARD);
        TopoDS_Face merged = TopoDS::Face(first.EmptyCopied());
        TopoDS_Wire boundary;
        BRep_Builder builder;
        builder.MakeWire(boundary);
        for (const auto& face : {first, second}) {
            for (TopExp_Explorer edges(face, TopAbs_EDGE); edges.More(); edges.Next()) {
                const auto edge = TopoDS::Edge(edges.Current());
                if (edge.IsSame(adjacency.FindKey(index))) continue;
                double start, end;
                const auto curve = BRep_Tool::CurveOnSurface(edge, face, start, end);
                if (curve.IsNull()) throw std::invalid_argument("IMPORT_SOLID_REPAIR_MISSING_PCURVE");
                builder.UpdateEdge(edge, curve, merged, BRep_Tool::Tolerance(edge));
                builder.Range(edge, merged, start, end);
                builder.Add(boundary, edge);
            }
        }
        builder.Add(merged, boundary);
        ShapeFix_Face fix(merged);
        fix.SetContext(replacements);
        fix.SetPrecision(1e-6);
        fix.SetMinTolerance(1e-7);
        fix.SetMaxTolerance(1e-3);
        fix.Perform();
        auto result = fix.Result();
        if (result.ShapeType() != TopAbs_FACE || !BRepCheck_Analyzer(result).IsValid())
            throw std::invalid_argument("IMPORT_SOLID_REPAIR_PERIODIC_FACE_FAILED");
        first.Orientation(orientation);
        second.Orientation(orientation);
        result.Orientation(orientation);
        replacements->Replace(first, result);
        replacements->Remove(second);
        consumed.Add(first);
        consumed.Add(second);
    }
    return replacements->Apply(shape);
}

std::filesystem::path temporary_step_path() {
    static std::atomic<uint64_t> sequence{0};
    const auto stamp = std::chrono::steady_clock::now().time_since_epoch().count();
    return std::filesystem::temp_directory_path() /
           ("occccad-" + std::to_string(stamp) + "-" + std::to_string(sequence.fetch_add(1)) +
            ".step");
}

class ScopedFile final {
public:
    explicit ScopedFile(std::filesystem::path value) : path(std::move(value)) {}
    ~ScopedFile() {
        std::error_code ignored;
        std::filesystem::remove(path, ignored);
    }
    std::filesystem::path path;
};

}  // namespace

std::vector<LoftSectionSpec> resolve_loft_correspondence(
    const std::vector<LoftSectionSpec>& sections) {
    auto resolved = resolve_loft_sections(sections);
    if (loft_has_bore(sections)) {
        const auto bores = resolve_loft_sections(loft_bore_sections(sections));
        for (std::size_t i = 0; i < bores.size(); ++i) {
            const auto& b = bores[i];
            resolved[i].bore =
                LoftLoopCorrespondence{b.region.id, b.seam_entity_id, b.reversed, b.seam_angle};
        }
    }
    return resolved;
}
// Use the exact boundary order used by loft_edges. No sampled vertex or
// preview line number becomes a saved section reference.
std::vector<std::vector<std::string>> loft_guide_anchors(
    const std::vector<LoftSectionSpec>& sections, const std::vector<LoftGuide>& guides) {
    return directed_loft_rails(sections, guides, false, nullptr).anchors;
}
SweepStartFrame sweep_start_frame(const SweepPathSpec& path) {
    gp_Pnt origin;
    gp_Vec normal;
    if (path.exact_path) {
        if (!path.curves.empty())
            throw std::invalid_argument("SWEEP_EXACT_PATH_INVALID");
        auto spine = exact_sweep_spine(path, nullptr);
        origin = spine.first;
        normal = spine.first_tangent;
    } else {
        if (path.curves.empty() || path.curves.size() > 256)
            throw std::invalid_argument("SWEEP_PATH_BUDGET");
        ProfilePadSpec spec;
        spec.plane_origin = path.plane_origin;
        spec.plane_normal = path.plane_normal;
        spec.plane_u_direction = path.plane_u_direction;
        const auto edge = make_profile_edge(path.curves.front(), profile_frame(spec));
        BRepAdaptor_Curve curve(edge);
        const bool reversed = edge.Orientation() == TopAbs_REVERSED;
        curve.D1(reversed ? curve.LastParameter() : curve.FirstParameter(), origin, normal);
        if (normal.Magnitude() < 1e-10)
            throw std::invalid_argument("SWEEP_PATH_SINGULAR");
        if (reversed)
            normal.Reverse();
        normal.Normalize();
    }
    return {to_vec3(origin), {normal.X(), normal.Y(), normal.Z()}};
}
std::vector<LoftSeamChoice> loft_seam_choices(const LoftSectionSpec& section, std::size_t count) {
    std::vector<LoftSeamChoice> result;
    if (!section.point_id.empty())
        return result;
    const auto curves = loft_curves(section);
    if (count == 0 || count > 64 || curves.empty())
        throw std::invalid_argument("INVALID_LOFT_SECTION_COUNT");
    if (loft_circle(section)) {
        const auto& c = curves.front();
        const double step = (c.reversed ? -2. : 2.) * M_PI / count;
        for (std::size_t i = 0; i < count; ++i)
            result.push_back(
                {c.entity_id, std::remainder(section.seam_angle + i * step, 2 * M_PI)});
    } else {
        if (curves.size() != count)
            throw std::invalid_argument("UNSUPPORTED_UNLIKE_LOFT_SECTIONS");
        for (const auto& curve : curves)
            result.push_back({curve.entity_id, 0});
    }
    return result;
}

std::vector<std::vector<Vec3>> loft_connection_points(
    const std::vector<LoftSectionSpec>& sections) {
    const auto count = loft_boundary_count(sections);
    std::vector<std::vector<Vec3>> result;
    for (const auto& section : sections) {
        std::vector<Vec3> points;
        if (!section.point_id.empty())
            points.assign(count, section.point);
        else
            for (const auto& edge : loft_edges(section, count)) {
                points.push_back(to_vec3(BRep_Tool::Pnt(TopExp::FirstVertex(edge, Standard_True))));
            }
        result.push_back(std::move(points));
    }
    return result;
}

struct OcctKernel::Impl {
    std::unordered_map<std::string,std::shared_ptr<BooleanPartition>> boolean_partitions;
    std::shared_ptr<BooleanPartition> boolean_partition(const TopoDS_Shape& target,const std::vector<NamedShape>& names,
        const TopoDS_Shape& tool,const std::vector<NamedShape>& tool_names){
        const auto key=region_inputs_key(target,names,tool,tool_names);
        const auto found=boolean_partitions.find(key);if(found!=boolean_partitions.end())return found->second;
        const auto freeze=[](const TopoDS_Shape& original,const std::vector<NamedShape>& source){
            std::ostringstream bytes;BRepTools::Write(original,bytes,Standard_False,Standard_False,TopTools_FormatVersion_CURRENT);
            std::istringstream input(bytes.str());BRep_Builder builder;TopoDS_Shape frozen;BRepTools::Read(frozen,input,builder);
            if(frozen.IsNull())throw std::runtime_error("BOOLEAN_REGION_FREEZE_FAILED");
            TopTools_IndexedMapOfShape before,after;TopExp::MapShapes(original,before);TopExp::MapShapes(frozen,after);
            if(before.Extent()!=after.Extent())throw std::runtime_error("BOOLEAN_REGION_FREEZE_TOPOLOGY_MISMATCH");
            std::vector<NamedShape> bound;for(const auto& n:source){const int index=before.FindIndex(n.shape);if(!index)throw std::runtime_error("BOOLEAN_REGION_SOURCE_OUTSIDE_INPUT");bound.push_back({n.ref,after(index)});}
            return std::make_pair(frozen,bound);
        };
        const auto a=freeze(target,names),b=freeze(tool,tool_names);
        auto result=partition_boolean(a.first,a.second,b.first,b.second,key);
        std::size_t bytes=result->bytes;for(const auto& entry:boolean_partitions)bytes+=entry.second->bytes;
        if(boolean_partitions.size()>=8||bytes>64*1024*1024)boolean_partitions.clear();
        if(result->bytes<=64*1024*1024)boolean_partitions.emplace(key,result);
        return result;
    }
    struct StoredGeometry {
        TopoDS_Shape shape;
        std::shared_ptr<const std::vector<uint8_t>> brep;
        uint64_t used = 0;
        bool validated = false;
        size_t charge = 0;
        bool restored_from_brep = false;
        std::optional<bool> continuation_roundtrip = std::nullopt;
    };

    // Checkpoints own immutable shapes and true history. OCCT operations remain
    // serialized by the Worker; eviction only drops cache ownership, never locals.
    using FeatureHistory = detail::ImmutablePrefix<FrozenFeatureResult::handle_type>;
    struct Stage {
        TopoDS_Shape shape;
        GeometryId geometry_id;
        std::vector<NamedShape> named;
        std::shared_ptr<const FeatureHistory> history;
        bool history_complete = false;
        bool pattern_context_complete = true;
        ToolContext tools, bodies, bases;
        size_t bytes = 0, compact_bytes = 0;
        mutable uint64_t used = 0;
    };
    std::unordered_map<std::string, std::shared_ptr<const Stage>> stages;
    detail::RetainedPrefixBudget<FrozenFeatureResult::handle_type> history_budget;
    size_t stage_bytes = 0, stage_budget = 128 * 1024 * 1024, stage_evictions = 0;
    uint64_t clock = 0;
    static size_t private_stage_bytes(const Stage& stage) {
        return stage.bytes - (stage.history ? stage.history->bytes : 0);
    }
    size_t additional_stage_bytes(const Stage& stage) const {
        return private_stage_bytes(stage) + history_budget.additional(stage.history);
    }
    void erase_stage(decltype(stages)::iterator stage) {
        stage_bytes -= private_stage_bytes(*stage->second);
        const auto before = history_budget.bytes();
        history_budget.release(stage->second->history);
        stage_bytes -= before - history_budget.bytes();
        stages.erase(stage);
    }
    void trim_stages(const Stage* incoming = nullptr) {
        while (!stages.empty() && stage_bytes + (incoming ? additional_stage_bytes(*incoming) : 0) > stage_budget) {
            auto oldest = std::min_element(stages.begin(), stages.end(), [](const auto& a,const auto& b){return a.second->used < b.second->used;});
            erase_stage(oldest); ++stage_evictions;
        }
    }
    detail::MeshReuse mesh_reuse;
    std::unordered_map<GeometryId, StoredGeometry> shapes;
    std::unordered_map<GeometryId, TopologyInfo> topologies;
    std::unordered_map<GeometryId, std::unordered_map<std::string, TopologyInfo>> topology_queries;
    size_t shape_bytes=0,shape_budget=128*1024*1024;
    bool retain_operation_graph=false;
    double accounting_ms = 0;
    size_t accounting_serializations = 0;
    void trim_shapes(const GeometryId& active) {
        // Active handles are also owned by local execution / stage checkpoints.
        // The current working shape may exceed admission budget; retain only it.
        while(shapes.size()>1 && (shapes.size()>16 || shape_bytes>shape_budget)) {
            auto oldest=shapes.end();
            for(auto it=shapes.begin();it!=shapes.end();++it)
                if(it->first!=active&&(oldest==shapes.end()||it->second.used<oldest->second.used))oldest=it;
            if(oldest==shapes.end())break;
            shape_bytes-=oldest->second.charge;
            topologies.erase(oldest->first);topology_queries.erase(oldest->first);shapes.erase(oldest);
        }
    }
    void adopt(const GeometryId& id,const TopoDS_Shape& shape,std::vector<uint8_t> bytes) {
        const auto previous=shapes.find(id);
        if(previous!=shapes.end()){previous->second.used=++clock;return;}
        const auto incoming=bytes.capacity()+bytes.size()*16;
        // Conservative additive charges reuse already serialized bytes. Shared
        // native graphs can be overcharged; accounting never re-encodes all
        // resident geometry or pins evicted OCCT handles.
        shapes.emplace(id,StoredGeometry{shape,std::make_shared<const std::vector<uint8_t>>(std::move(bytes)),++clock,false,incoming});
        shape_bytes+=incoming;
        if(retain_operation_graph)return;
        trim_shapes(id);
    }

    GeometryId store(const TopoDS_Shape& shape) {
        if (shape.IsNull()) {
            throw std::runtime_error("cannot store a null shape");
        }
        std::vector<uint8_t> bytes = write_brep(shape);
        const GeometryId id = make_geometry_id(bytes.data(), bytes.size());
        adopt(id,shape,std::move(bytes));
        return id;
    }

    GeometryId load(const std::vector<uint8_t>& data, bool frozen = false) {
        if (data.empty()) throw std::invalid_argument("B-Rep data must not be empty");
        const auto id = make_geometry_id(data.data(), data.size());
        auto resident = shapes.find(id);
        // Reading a gp_Dir can normalize the last bit of an existing
        // chamfer plane. Never propagate that change into descendant B-Rep
        // and Naming digests. Check only accepted continuation inputs, once
        // per resident geometry. A rejected checkpoint uses full replay.
        const auto verify = [&](StoredGeometry& stored) {
            if (!frozen) return;
            if (!stored.continuation_roundtrip.has_value())
                stored.continuation_roundtrip = write_brep(stored.shape) == data;
            if (!*stored.continuation_roundtrip)
                throw std::invalid_argument("PART_CONTINUATION_BREP_ROUNDTRIP");
        };
        if (resident != shapes.end() && (!frozen || resident->second.restored_from_brep)) {
            verify(resident->second);
            resident->second.used = ++clock;
            return id;
        }
        std::istringstream stream(std::string(data.begin(), data.end()), std::ios::binary);
        BRep_Builder builder;
        TopoDS_Shape shape;
        BRepTools::Read(shape, stream, builder);
        if (stream.bad() || shape.IsNull()) throw std::runtime_error("B-Rep deserialization failed");
        if (resident != shapes.end()) {
            // An accepted continuation depends on the frozen bytes. A native
            // shape produced in this process can differ from reading those
            // bytes (e.g. circle axes with signed zero components).
            resident->second.shape = shape;
            resident->second.used = ++clock;
        } else {
            adopt(id, shape, data);
            resident = shapes.find(id);
        }
        resident->second.restored_from_brep = true;
        verify(resident->second);
        return id;
    }

    TopoDS_Shape& find(const GeometryId& id) {
        const auto iterator = shapes.find(id);
        if (iterator == shapes.end()) {
            throw std::out_of_range("geometry is not resident: " + id);
        }
        iterator->second.used=++clock;
        return iterator->second.shape;
    }
};

OcctKernel::OcctKernel(bool retain_operation_graph) : impl_(std::make_unique<Impl>()) {
    impl_->retain_operation_graph=retain_operation_graph;
}
OcctKernel::~OcctKernel() = default;
OcctKernel::OcctKernel(OcctKernel&&) noexcept = default;
OcctKernel& OcctKernel::operator=(OcctKernel&&) noexcept = default;

std::vector<BooleanRegion> OcctKernel::analyze_boolean_regions(const BodyToolInput& target,const BodyToolInput& tool,
    const std::function<bool()>& cancelled){
    const auto load=[&](const BodyToolInput& source){
        const auto shape=impl_->find(loadBrepr(source.brep));validate_body_solid_set(shape);
        if(source.geometry_id!=make_geometry_id(source.brep.data(),source.brep.size()))throw std::invalid_argument("BOOLEAN_REGION_SNAPSHOT_MISMATCH");
        TopTools_IndexedMapOfShape faces,edges,vertices;TopExp::MapShapes(shape,TopAbs_FACE,faces);TopExp::MapShapes(shape,TopAbs_EDGE,edges);TopExp::MapShapes(shape,TopAbs_VERTEX,vertices);
        if(source.topology.size()!=static_cast<std::size_t>(faces.Extent()+edges.Extent()+vertices.Extent()))throw std::invalid_argument("BOOLEAN_REGION_NAMING_INCOMPLETE");
        std::vector<NamedShape> names;std::unordered_set<std::string> keys;
        for(const auto& n:source.topology){const auto& map=n.type==TopologyType::FACE?faces:n.type==TopologyType::EDGE?edges:vertices;
            SemanticTopologyRef ref{n.feature_id,n.output_slot,n.source_ids};
            if(!n.local_id||n.local_id>static_cast<unsigned>(map.Extent())||!keys.insert(ref_key(ref)).second)throw std::invalid_argument("BOOLEAN_REGION_NAMING_INVALID");
            names.push_back({ref,map(static_cast<int>(n.local_id))});}
        return std::make_pair(shape,names);
    };
    if(cancelled&&cancelled())throw std::runtime_error("EVALUATION_CANCELLED");
    const auto a=load(target),b=load(tool);const auto partition=impl_->boolean_partition(a.first,a.second,b.first,b.second);
    std::vector<BooleanRegion> result;
    for(const auto& c:partition->cells){if(cancelled&&cancelled())throw std::runtime_error("EVALUATION_CANCELLED");result.push_back({c.ref,impl_->store(c.shape),c.target,c.tool});}
    return result;
}
void OcctKernel::clear_runtime_cache() {impl_->mesh_reuse.clear();impl_->boolean_partitions.clear();impl_->stages.clear();impl_->history_budget.clear();impl_->stage_bytes=0;}
void OcctKernel::set_runtime_cache_budget(size_t bytes) {impl_->stage_budget=bytes;impl_->trim_stages();}
size_t OcctKernel::runtime_cache_bytes() const noexcept {return impl_->stage_bytes;}

size_t OcctKernel::resident_count() const noexcept {
    return impl_->shapes.size();
}

bool OcctKernel::is_loaded(const GeometryId& id) const noexcept {
    return impl_->shapes.find(id) != impl_->shapes.end();
}

GeometryId OcctKernel::loadBrepr(const std::vector<uint8_t>& data) {
    return impl_->load(data);
}

GeometryId OcctKernel::loadStep(const std::string& path) {
    STEPControl_Reader reader;
    const IFSelect_ReturnStatus status = reader.ReadFile(path.c_str());
    if (status != IFSelect_RetDone) {
        throw std::runtime_error("STEP read failed: " + path);
    }
    if (reader.TransferRoots() == 0) {
        throw std::runtime_error("STEP file contains no transferable roots: " + path);
    }
    return impl_->store(reader.OneShape());
}

uint32_t OcctKernel::inspectStepRootCount(const std::string& path) {
    STEPControl_Reader reader;
    if (reader.ReadFile(path.c_str()) != IFSelect_RetDone) {
        throw std::runtime_error("STEP read failed: " + path);
    }
    const int count = reader.NbRootsForTransfer();
    if (count <= 0) {
        throw std::runtime_error("STEP file contains no transferable roots: " + path);
    }
    return static_cast<uint32_t>(count);
}

GeometryId OcctKernel::loadStepRoot(const std::string& path, const uint32_t root_index) {
    STEPControl_Reader reader;
    if (reader.ReadFile(path.c_str()) != IFSelect_RetDone) {
        throw std::runtime_error("STEP read failed: " + path);
    }
    const int count = reader.NbRootsForTransfer();
    if (root_index == 0U || root_index > static_cast<uint32_t>(count)) {
        throw std::invalid_argument("STEP root index is out of range");
    }
    if (!reader.TransferRoot(static_cast<int>(root_index))) {
        throw std::runtime_error("STEP root transfer failed");
    }
    const TopoDS_Shape shape = reader.Shape(1);
    if (shape.IsNull()) {
        throw std::runtime_error("STEP root produced an empty shape");
    }
    return impl_->store(shape);
}

std::vector<GeometryId> OcctKernel::splitSolids(const GeometryId& id) {
    // Copy the handle before store() grows the unordered map.
    const TopoDS_Shape shape = impl_->find(id);
    for (const auto type : {TopAbs_FACE, TopAbs_EDGE, TopAbs_VERTEX}) {
        if (TopExp_Explorer(shape, type, TopAbs_SOLID).More())
            throw std::invalid_argument("IMPORT_UNSUPPORTED_NON_SOLID_GEOMETRY");
    }
    std::vector<GeometryId> result;
    for (TopExp_Explorer explorer(shape, TopAbs_SOLID); explorer.More(); explorer.Next()) {
        const auto solid = explorer.Current();
        result.push_back(impl_->store(solid));
    }
    if (result.empty())
        throw std::invalid_argument("IMPORT_REQUIRES_SOLID_GEOMETRY");
    return result;
}

GeometryId OcctKernel::repairImportedGeometry(const GeometryId& id) {
    const auto& shape=impl_->find(id);const auto info=getTopologySummary(id);
    if(info.geometry_domain=="SOLID_SET")return repairImportedSolid(id);
    if(info.face_count+info.edge_count+info.vertex_count==0||!BRepCheck_Analyzer(shape).IsValid())
        throw std::invalid_argument("IMPORT_INVALID_OPEN_GEOMETRY");
    Bnd_Box bounds;BRepBndLib::Add(shape,bounds);
    if(bounds.IsVoid()||bounds.IsWhole()||bounds.IsOpenXmin()||bounds.IsOpenXmax()||bounds.IsOpenYmin()||bounds.IsOpenYmax()||bounds.IsOpenZmin()||bounds.IsOpenZmax())
        throw std::invalid_argument("IMPORT_INVALID_OPEN_GEOMETRY");
    // Open geometry must retain its domain: no implicit sewing, capping, or
    // tolerance growth before allocating the frozen identity map.
    return id;
}

GeometryId OcctKernel::repairImportedSolid(const GeometryId& id) {
    const TopoDS_Shape original = impl_->find(id);
    TopTools_IndexedMapOfShape solids;
    TopExp::MapShapes(original, TopAbs_SOLID, solids);
    if (solids.Extent() < 1)
        throw std::invalid_argument("IMPORT_REQUIRES_SOLID_DEFINITION");
    for (const auto type : {TopAbs_FACE, TopAbs_EDGE, TopAbs_VERTEX})
        if (TopExp_Explorer(original, type, TopAbs_SOLID).More())
            throw std::invalid_argument("IMPORT_UNSUPPORTED_NON_SOLID_GEOMETRY");
    const auto original_solid_count=solids.Extent();
    if (BRepCheck_Analyzer(original).IsValid())
        return id;
    // Heal before allocating persistent naming, on a copy of immutable input.
    // Internal length units are mm: precision 1e-6, maximum repair tolerance 1e-3.
    ShapeFix_Shape fix(BRepBuilderAPI_Copy(original, true, false).Shape());
    fix.SetPrecision(1e-6);
    fix.SetMinTolerance(1e-7);
    fix.SetMaxTolerance(1e-3);
    fix.Perform();
    TopoDS_Shape repaired = fix.Shape();
    if (!BRepCheck_Analyzer(repaired).IsValid()) {
        repaired = repair_split_cylindrical_faces(repaired);
    }
    solids.Clear();
    TopExp::MapShapes(repaired, TopAbs_SOLID, solids);
    BRepCheck_Analyzer analysis(repaired);
    if (solids.Extent() != original_solid_count || !analysis.IsValid()) {
        std::string diagnostic;
        TopTools_IndexedMapOfShape shapes;
        TopExp::MapShapes(repaired, shapes);
        for (int index = 1; index <= shapes.Extent(); ++index) {
            const auto result = analysis.Result(shapes(index));
            if (result.IsNull()) continue;
            for (result->InitContextIterator(); result->MoreShapeInContext(); result->NextShapeInContext()) {
                for (BRepCheck_ListIteratorOfListOfStatus status(result->StatusOnShape()); status.More(); status.Next()) {
                    if (status.Value() != BRepCheck_NoError && diagnostic.size() < 512)
                        diagnostic += " shape=" + std::to_string(index) + " type=" + std::to_string(shapes(index).ShapeType()) + " contextIndex=" + std::to_string(shapes.FindIndex(result->ContextualShape())) + " status=" + std::to_string(status.Value());
                }
            }
        }
        throw std::invalid_argument("IMPORT_SOLID_REPAIR_FAILED:" + diagnostic);
    }
    for (const auto type : {TopAbs_FACE, TopAbs_EDGE, TopAbs_VERTEX}) {
        if (TopExp_Explorer(repaired, type, TopAbs_SOLID).More())
            throw std::invalid_argument("IMPORT_SOLID_REPAIR_LEFT_LOOSE_TOPOLOGY");
    }
    return impl_->store(repaired);
}

GeometryId OcctKernel::combine(const std::vector<PlacedGeometry>& components) {
    if (components.empty()) {
        throw std::invalid_argument("exchange export requires at least one component");
    }
    BRep_Builder builder;
    TopoDS_Compound compound;
    builder.MakeCompound(compound);
    for (const auto& component : components) {
        gp_Trsf transform;
        transform.SetRotation(gp_Quaternion(component.rotation.x, component.rotation.y,
                                            component.rotation.z, component.rotation.w));
        transform.SetTranslationPart(
            gp_Vec(component.translation.x, component.translation.y, component.translation.z));
        builder.Add(compound, impl_->find(component.geometry_id).Moved(TopLoc_Location(transform)));
    }
    return impl_->store(compound);
}

GeometryId OcctKernel::loadStepData(const std::vector<uint8_t>& data) {
    if (data.empty()) {
        throw std::invalid_argument("STEP data must not be empty");
    }
    ScopedFile temporary(temporary_step_path());
    std::ofstream stream(temporary.path, std::ios::binary);
    stream.write(reinterpret_cast<const char*>(data.data()),
                 static_cast<std::streamsize>(data.size()));
    stream.close();
    if (!stream) {
        throw std::runtime_error("cannot write temporary STEP input");
    }
    return loadStep(temporary.path.string());
}

void OcctKernel::unload(const GeometryId& id) {
    const auto found=impl_->shapes.find(id);
    if(found!=impl_->shapes.end()){impl_->shape_bytes-=found->second.charge;impl_->shapes.erase(found);}
    impl_->topologies.erase(id);
    impl_->topology_queries.erase(id);
}

GeometryId OcctKernel::createBox(const double dx, const double dy, const double dz) {
    validate_positive(dx, "dx");
    validate_positive(dy, "dy");
    validate_positive(dz, "dz");
    return impl_->store(BRepPrimAPI_MakeBox(dx, dy, dz).Shape());
}

GeometryId OcctKernel::createRectangularPad(const RectangularPadSpec& spec) {
    return impl_->store(make_rectangular_pad(spec));
}

GeometryId OcctKernel::evaluateRectangularPads(const std::vector<RectangularPadSpec>& specs,
                                               const std::vector<uint8_t>& base_brep) {
    TopoDS_Shape result;
    if (!base_brep.empty()) {
        const GeometryId base_id = loadBrepr(base_brep);
        result = impl_->find(base_id);
    }
    for (const auto& spec : specs) {
        const TopoDS_Shape pad = make_rectangular_pad(spec);
        if (result.IsNull()) {
            result = pad;
            continue;
        }
        BRepAlgoAPI_Fuse fuse(result, pad);
        fuse.Build();
        if (!fuse.IsDone()) {
            throw std::runtime_error("feature chain boolean fuse failed");
        }
        result = fuse.Shape();
    }
    if (result.IsNull()) {
        throw std::invalid_argument("feature chain contains no solid geometry");
    }
    return impl_->store(result);
}

ProfileEvaluationResult OcctKernel::evaluateProfilePadsWithHistory(
    const std::vector<ProfilePadSpec>& specs, const std::vector<uint8_t>& base_brep,
    const ImportTopologySeed* import_seed, const PartRuntimeOptions& runtime) {
    const auto mesh_admission=impl_->mesh_reuse.on_failure();
    PartRuntimeStats local_stats;
    auto& stats = runtime.stats ? *runtime.stats : local_stats;
    stats = {};
    const auto integrations_before=detail::volume_integration_calls();
    const auto accounting_started=impl_->accounting_ms;
    const auto accounting_serializations_started=impl_->accounting_serializations;
    ShapeFacts facts;
    facts.cancelled = runtime.cancelled;
    facts.allow_incremental_checks = !runtime.force_cold;
    facts.stats = &stats;
    const auto base_started=std::chrono::steady_clock::now();
    const auto evictions_before = impl_->stage_evictions;
    const auto check_cancel = [&](){if(runtime.cancelled && runtime.cancelled())throw std::runtime_error("EVALUATION_CANCELLED");};
    const auto check_admission=[&](){const auto& probe=runtime.fresh_cancelled?runtime.fresh_cancelled:runtime.cancelled;if(probe&&probe())throw std::runtime_error("EVALUATION_CANCELLED");};
    const bool cache_stages = !runtime.force_cold && !runtime.continuation && runtime.stage_keys.size() == specs.size();
    check_cancel();
    if(runtime.force_cold) {
        // No borrowed OCCT handles survive across a coarse request. The caller's
        // frozen BREP inputs restore exact data; resident Shapes cannot mask defects.
        impl_->boolean_partitions.clear();impl_->mesh_reuse.clear();
        impl_->shapes.clear();impl_->topologies.clear();impl_->topology_queries.clear();impl_->shape_bytes=0;
    }
    TopTools_IndexedMapOfShape accounted_shapes;
    std::vector<size_t> accounted_charges;
    const auto shape_charge=[&](const TopoDS_Shape& shape){
        const auto known=accounted_shapes.FindIndex(shape);
        if(known)return accounted_charges[known-1];
        size_t bytes=0;
        for(const auto& entry:impl_->shapes)if(entry.second.shape.IsSame(shape)){bytes=entry.second.brep->capacity()*16;break;}
        if(!bytes){bytes=write_brep(shape).size()*16;++impl_->accounting_serializations;}
        accounted_shapes.Add(shape);accounted_charges.push_back(bytes);return bytes;
    };
    const auto freeze_tool=[&](ToolBuild tool){
        const auto began=std::chrono::steady_clock::now();
        if(cache_stages&&!specs.empty()&&!tool.shape.IsNull()){
            tool.retained_charge=shape_charge(tool.shape);tool.retained_shape=tool.shape;
        }
        auto frozen=std::make_shared<const ToolBuild>(std::move(tool));
        impl_->accounting_ms+=std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-began).count();
        return frozen;
    };
    std::shared_ptr<const Impl::Stage> restored;
    size_t resume = 0;
    std::vector<bool> needs_pattern_context(specs.size()+1,false);
    for(size_t i=specs.size();i>0;--i)
        needs_pattern_context[i-1]=needs_pattern_context[i]||specs[i-1].generator=="SOLID_PATTERN";
    if(cache_stages) {
        for(size_t i=specs.size();i>0;--i) {
            const auto found=impl_->stages.find(runtime.stage_keys[i-1]);
            if(found!=impl_->stages.end()&&(found->second->pattern_context_complete||!needs_pattern_context[i])){
                restored=found->second;restored->used=++impl_->clock;resume=i;break;
            }
        }
    }
    TopoDS_Shape result;
    GeometryId result_id;
    std::vector<NamedShape> live_named;
    if (!restored && !base_brep.empty()) {
        if (runtime.continuation) {
            try {
                result_id = impl_->load(base_brep, true);
            } catch (const Standard_Failure&) {
                throw std::invalid_argument("PART_CONTINUATION_BREP_INVALID");
            } catch (const std::runtime_error&) {
                throw std::invalid_argument("PART_CONTINUATION_BREP_INVALID");
            }
        } else {
            result_id = loadBrepr(base_brep);
        }
        result = impl_->find(result_id);
    }
    ProfileEvaluationResult evaluation;
    bool result_validated=false;
    bool topology_history_complete = base_brep.empty();
    if (runtime.continuation && !restored) {
        const auto& frozen = *runtime.continuation;
        const auto& root = frozen.header();
        if (runtime.force_cold || import_seed || specs.empty() || needs_pattern_context.front() ||
            result.IsNull() || root.result_geometry_id != result_id || !root.topology_history_complete ||
            root.body_id != specs.front().body_id || root.feature_id != specs.front().input_feature_id)
            throw std::invalid_argument("PART_CONTINUATION_MISMATCH");
        std::array<TopTools_IndexedMapOfShape, 3> locators;
        TopExp::MapShapes(result, TopAbs_FACE, locators[0]);
        TopExp::MapShapes(result, TopAbs_EDGE, locators[1]);
        TopExp::MapShapes(result, TopAbs_VERTEX, locators[2]);
        const auto count = locators[0].Extent() + locators[1].Extent() + locators[2].Extent();
        TopTools_IndexedMapOfShape named;
        live_named.reserve(count);
        frozen.visit_outputs([&](auto type, auto local_id, const auto& ref, const auto& evidence) {
            check_cancel();
            const auto& shapes = locators[type == PersistentTopologyType::face ? 0 : type == PersistentTopologyType::edge ? 1 : 2];
            if (!local_id || local_id > static_cast<std::size_t>(shapes.Extent()))
                throw std::invalid_argument("PART_CONTINUATION_LOCATOR_RANGE");
            const auto& shape = shapes(static_cast<int>(local_id));
            if (named.Contains(shape)) throw std::invalid_argument("PART_CONTINUATION_LOCATOR_DUPLICATE");
            named.Add(shape);
            live_named.push_back({ref, shape});
            facts.named.emplace(shape, ShapeFacts::NamedEvidence{ref_key(ref), &evidence});
        });
        if (named.Extent() != count)
            throw std::invalid_argument("PART_CONTINUATION_LOCATOR_COVERAGE");
        evaluation.feature_results = FeatureResultSequence({runtime.continuation});
        facts.materials.emplace(result, true);
        facts.validated.insert(result);
        topology_history_complete = root.topology_history_complete;
        result_validated = true;
    }
    if (import_seed && !restored) {
        const auto& seed = *import_seed;
        const std::string bytes(base_brep.begin(), base_brep.end());
        if (base_brep.empty() || seed.feature_id.empty() || seed.body_id.empty() || !seed.result_id.empty() ||
            make_geometry_id(bytes) != "sha256:" + seed.brep_sha256)
            throw std::invalid_argument("IMPORT_SEED_SNAPSHOT_MISMATCH");
        TopTools_IndexedMapOfShape solids, faces, edges, vertices;
        TopExp::MapShapes(result, TopAbs_SOLID, solids);
        TopExp::MapShapes(result, TopAbs_FACE, faces);
        TopExp::MapShapes(result, TopAbs_EDGE, edges);
        TopExp::MapShapes(result, TopAbs_VERTEX, vertices);
        const auto* frozen = !runtime.force_cold && runtime.base_stage ? &*runtime.base_stage : nullptr;
        if (solids.Extent() < 1 || (!frozen && !BRepCheck_Analyzer(result).IsValid()))
            throw std::invalid_argument("IMPORT_NAMING_REQUIRES_VALID_SOLID_DEFINITION");
        for (const auto type : {TopAbs_FACE, TopAbs_EDGE, TopAbs_VERTEX})
            if (TopExp_Explorer(result, type, TopAbs_SOLID).More())
                throw std::invalid_argument("IMPORT_NAMING_REQUIRES_VALID_SOLID_DEFINITION");
        if(!frozen) {
            for(TopExp_Explorer members(result,TopAbs_SOLID);members.More();members.Next())
                if(!has_material(members.Current(),&facts))throw std::invalid_argument("IMPORT_NAMING_REQUIRES_VALID_SOLID_DEFINITION");
            facts.validated.insert(result);
        }
        if (seed.identities.size() != static_cast<std::size_t>(faces.Extent() + edges.Extent() + vertices.Extent()))
            throw std::invalid_argument("IMPORT_SEED_COVERAGE_MISMATCH");
        std::unordered_map<std::string, const SemanticTopologyOutput*> frozen_outputs;
        if (frozen) {
            if (frozen->geometry_id != result_id || frozen->root.result_geometry_id != result_id ||
                frozen->root.feature_id != seed.feature_id || frozen->root.body_id != seed.body_id ||
                !frozen->root.topology_history_complete || !frozen->validated ||
                frozen->root.semantic_outputs.size() != seed.identities.size() ||
                frozen->root.topology_history.lineage.size()!=seed.identities.size() ||
                frozen->root.topology_history.policy_digest!=topology_policy_digest() ||
                frozen->root.topology_history.evidence_digest.empty())
                throw std::invalid_argument("IMPORT_BASE_STAGE_SNAPSHOT_MISMATCH");
            for (const auto& output : frozen->root.semantic_outputs) {
                const auto key = std::to_string(static_cast<int>(output.topology_type)) + "/" + std::to_string(output.local_id);
                if (!frozen_outputs.emplace(key, &output).second)
                    throw std::invalid_argument("IMPORT_BASE_STAGE_DUPLICATE_LOCATOR");
            }
            facts.materials.emplace(result,true);facts.validated.insert(result);
            stats.base_stage_restored = true;
        }
        FeatureResult root=frozen?frozen->root:FeatureResult{};
        root.feature_id = seed.feature_id;
        root.body_id = seed.body_id;
        root.result_geometry_id = result_id;
        root.topology_history_complete = true;
        root.topology_history.feature_id = seed.feature_id;
        root.topology_history.result_geometry_id = result_id;
        root.topology_history.policy_digest = topology_policy_digest();
        std::unordered_set<std::string> ids, locators;
        ids.reserve(seed.identities.size());
        locators.reserve(seed.identities.size());
        for (const auto& entry : seed.identities) {
            check_cancel();
            const auto* map = entry.topology_type == PersistentTopologyType::face ? &faces :
                              entry.topology_type == PersistentTopologyType::edge ? &edges :
                              entry.topology_type == PersistentTopologyType::vertex ? &vertices : nullptr;
            const auto locator = std::to_string(static_cast<int>(entry.topology_type)) + "/" + std::to_string(entry.local_id);
            if (!map || entry.local_id == 0 || entry.local_id > static_cast<std::uint64_t>(map->Extent()) ||
                entry.stable_id.empty() || !ids.insert(entry.stable_id).second ||
                !locators.insert(locator).second)
                throw std::invalid_argument("IMPORT_SEED_INVALID_IDENTITY_MAP");
            const auto shape = (*map)(static_cast<int>(entry.local_id));
            SemanticTopologyRef ref{seed.feature_id, "import.topology", {entry.stable_id}};
            SelectionEvidence evidence;
            if (frozen) {
                const auto source = frozen_outputs.find(locator);
                if (source == frozen_outputs.end() || !same_ref(source->second->semantic_ref, ref))
                    throw std::invalid_argument("IMPORT_BASE_STAGE_IDENTITY_MISMATCH");
                facts.named.emplace(shape,ShapeFacts::NamedEvidence{ref_key(ref),&source->second->evidence});
            } else {
                evidence = topology_evidence(shape, &facts);
                append_semantic_role(evidence, ref, entry.topology_type);
            }
            if(!frozen)root.semantic_outputs.push_back({ref, entry.topology_type, entry.local_id, evidence});
            live_named.push_back({ref, shape});
        }
        if(!frozen) {
        const auto adjacency = indexed_adjacency(live_named);
        for (std::size_t i = 0; i < live_named.size(); ++i) {
            auto& output = root.semantic_outputs[i];
            for (const auto neighbor : adjacency[i])
                output.evidence.adjacent.push_back(live_named[neighbor].ref);
            sort_refs(output.evidence.adjacent);
            root.topology_history.lineage.push_back({{}, output.semantic_ref, TopologyLineageKind::generated, output.evidence});
        }
        root.topology_history.evidence_digest = topology_history_digest(root.topology_history);
        }
        evaluation.feature_results.push_back(std::move(root));
        topology_history_complete = true;
        result_validated = true;
    }

    ToolContext pattern_tools, pattern_bodies, pattern_range_bases;
    std::set<std::string> range_starts;
    std::set<std::string> required_pattern_tools, required_pattern_bodies;
    for (const auto& spec : specs) {
        if (spec.generator != "SOLID_PATTERN")
            continue;
        auto sources = spec.additional_pattern_sources;
        sources.insert(sources.begin(), {spec.pattern_source_feature_id, spec.pattern_source_kind,
                                         spec.pattern_start_feature_id});
        for (const auto& source : sources) {
            if (source.source_kind == "GENERATOR_TOOL") {
                const auto seed = std::find_if(specs.begin(), specs.end(), [&](const auto& input) {
                    return input.feature_id == source.feature_id;
                });
                if (seed != specs.end() && seed->generator == "HOLE") {
                    if (seed->extent != "BLIND" && seed->extent != "THROUGH_ALL")
                        throw std::invalid_argument("PATTERN_REEXECUTION_UNSUPPORTED");
                    if (seed->body_id != spec.body_id || spec.body_operation != "REMOVE")
                        throw std::invalid_argument("PATTERN_HOLE_TOOL_CONTRACT_INVALID");
                }
                required_pattern_tools.insert(source.feature_id);
            } else if(source.source_kind!="FEATURE_REEXECUTION")
                required_pattern_bodies.insert(source.feature_id);
            if (source.source_kind == "FEATURE_DELTA")
                range_starts.insert(source.start_feature_id);
        }
    }
    if (import_seed && !result.IsNull() && !restored &&
        (cache_stages || required_pattern_bodies.count(import_seed->feature_id))) {
        ToolBuild stage; stage.shape=result;stage.named=live_named;
        stage.topology_history_complete=topology_history_complete;
        pattern_bodies.emplace(import_seed->feature_id,freeze_tool(std::move(stage)));
    }
    if(restored) {
        result=restored->shape;result_id=restored->geometry_id;live_named=restored->named;
        evaluation.feature_results=FeatureResultSequence(restored->history->materialize());topology_history_complete=restored->history_complete;
        result_validated=true;
        pattern_tools=restored->tools;pattern_bodies=restored->bodies;pattern_range_bases=restored->bases;
        std::unordered_map<std::string,const FeatureResult*> restored_headers;
        for(size_t i=0;i<evaluation.feature_results.size();++i) {
            const auto& header=evaluation.feature_results.frozen(i)->header();
            restored_headers.emplace(header.feature_id,&header);
        }
        for(size_t i=0;i<resume;++i) {
            stats.reused_feature_ids.push_back(specs[i].feature_id);
            const auto found=restored_headers.find(specs[i].feature_id);
            if(found!=restored_headers.end())stats.stages.push_back({specs[i].feature_id,runtime.stage_keys[i],found->second->result_geometry_id,true});
        }
        stats.stages_reused=resume;
        // Re-adopt the saved BREP handle if the repository was explicitly unloaded.
        if(!is_loaded(result_id))impl_->store(result);
        facts.materials.emplace(result,true);facts.validated.insert(result);
        if (!evaluation.feature_results.empty()) {
            std::unordered_map<std::string,const SelectionEvidence*> evidence;
            evaluation.feature_results.frozen(evaluation.feature_results.size()-1)->visit_outputs([&](auto,auto,const auto& ref,const auto& value){
                evidence.emplace(ref_key(ref),&value);
            });
            for(const auto& named:live_named) {
                const auto found=evidence.find(ref_key(named.ref));
                if(found!=evidence.end()) {
                    facts.named.emplace(named.shape,ShapeFacts::NamedEvidence{found->first,found->second});
                }
            }
        }
    }
    if(!evaluation.feature_results.empty() && facts.named.empty()) {
        std::unordered_map<std::string,const SelectionEvidence*> root_evidence;
        evaluation.feature_results.frozen(evaluation.feature_results.size()-1)->visit_outputs([&](auto,auto,const auto& ref,const auto& evidence){root_evidence.emplace(ref_key(ref),&evidence);});
        for(const auto& named:live_named) {
            const auto found=root_evidence.find(ref_key(named.ref));
            if(found!=root_evidence.end())facts.named.emplace(named.shape,ShapeFacts::NamedEvidence{found->first,found->second});
        }
    }
    using FeatureHistory=Impl::FeatureHistory;
    std::shared_ptr<const FeatureHistory> history=restored?restored->history:nullptr;
    if(!history && cache_stages)
        for(size_t i=0;i<evaluation.feature_results.size();++i)history=FeatureHistory::append(history,evaluation.feature_results.frozen(i),evaluation.feature_results.frozen(i)->charged_bytes());
    stats.base_ms=std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-base_started).count();
    for (size_t spec_index=resume;spec_index<specs.size();++spec_index) {
        const auto& spec=specs[spec_index];
        check_cancel();
        const auto exact_started=std::chrono::steady_clock::now();
        try {
            if ((!spec.opposite_extent.empty() || spec.opposite_offset != 0 || spec.extrusion_draft != 0 ||
                 spec.extrusion_direction.x != 0 || spec.extrusion_direction.y != 0 || spec.extrusion_direction.z != 0) &&
                (spec.generator != "LINEAR_EXTRUDE" || (spec.rib && (!spec.opposite_extent.empty() || spec.opposite_offset!=0 || spec.extrusion_draft!=0))))
                throw std::invalid_argument("LINEAR_EXTRUSION_REQUIRED");
            if(spec.extent=="TO_PLANE"||spec.extent=="TO_NEXT" || spec.extent=="TO_LAST"||spec.extent=="TO_SURFACE") {
                if(spec.generator!="LINEAR_EXTRUDE" && spec.generator!="HOLE" && !spec.generator.empty())throw std::invalid_argument("TO_PLANE_REQUIRES_LINEAR_EXTRUDE");
                if(spec.body_operation!="ADD" && spec.body_operation!="NEW_BODY" && spec.body_operation!="REMOVE")throw std::invalid_argument("TO_PLANE_OPERATION_UNSUPPORTED");
            }
            if(!std::isfinite(spec.start_offset)||!std::isfinite(spec.end_offset))throw std::invalid_argument("EXTRUDE_OFFSET_INVALID");
            if((spec.start_offset!=0||spec.end_offset!=0)&&(spec.generator!="LINEAR_EXTRUDE"&&!spec.generator.empty()))throw std::invalid_argument("EXTRUDE_OFFSET_REQUIRES_LINEAR_EXTRUDE");
            if(spec.end_offset!=0&&spec.extent!="TO_PLANE"&&spec.extent!="TO_NEXT" && spec.extent!="TO_LAST"&&spec.extent!="TO_SURFACE")throw std::invalid_argument("END_OFFSET_REQUIRES_ASSOCIATED_TERMINATION");
            if(spec.start_offset!=0&&spec.extent=="THROUGH_ALL")throw std::invalid_argument("THROUGH_ALL_START_OFFSET_UNSUPPORTED");
            const auto input_shape = result;
            const auto input_id = result_id;
            const auto& input_named = live_named;
            if (range_starts.count(spec.feature_id) && !material_range_start(spec))
                throw std::invalid_argument("PATTERN_RANGE_INVALID");
            if ((cache_stages || range_starts.count(spec.feature_id)) && material_range_start(spec)) {
                ToolBuild baseline;baseline.shape=result;baseline.named=live_named;
                baseline.feature_id=spec.input_feature_id;
                baseline.topology_history_complete=topology_history_complete;
                pattern_range_bases.insert_or_assign(spec.feature_id,freeze_tool(private_stage(baseline)));
            }
            ToolBuild tool;
            const bool split_owner = spec.generator == "SPLIT_BODY";
            const bool split_output = spec.generator == "SPLIT_RESULT";
            const bool pattern_output=spec.generator=="PATTERN_RESULT";
            const bool modifier = spec.generator == "FILLET" || spec.generator == "CHAMFER" ||
                                  spec.generator == "DRAFT" || spec.generator == "SHELL" || spec.generator == "SPLIT_FACE" ||
                                  spec.generator == "DELETE_FACE" || spec.generator == "REPLACE_FACE" ||
                                  spec.generator == "MERGE_FACES" || spec.generator == "MERGE_FACES_BODY";
            if(!modifier && !split_owner && !split_output && spec.generator!="SOLID_PATTERN" && spec.generator!="BOOLEAN")++stats.generator_calls;
            if (modifier || split_owner) {
                tool.feature_id = spec.feature_id;
            } else if (spec.generator == "SOLID_PATTERN") {
                auto pattern_spec=spec;
                resolve_pattern_path(pattern_spec,runtime);
                auto pattern_stock=input_shape;
                std::vector<NamedShape> target_names;
                if(!spec.tools.empty()){
                    if(spec.pattern_result_mode!="MEMBER_TOOLS" || spec.tools.size()!=1)throw std::invalid_argument("PATTERN_TARGET_STAGE_INVALID");
                    GeometryFeatureInput input;input.source=std::make_shared<BodyToolInput>(spec.tools.front());
                    const auto target=detail::read_geometry_input(input);
                    validate_body_solid_set(target.shape);
                    pattern_stock=target.shape;
                    for(const auto& n:target.named)target_names.push_back({n.ref,n.shape});
                }
                const auto& pattern_names=spec.tools.empty()?input_named:target_names;
                auto sources=pattern_spec.additional_pattern_sources;sources.insert(sources.begin(),{pattern_spec.pattern_source_feature_id,pattern_spec.pattern_source_kind,pattern_spec.pattern_start_feature_id});
                if(sources.size()>32)throw std::invalid_argument("PATTERN_SEED_SET_INVALID");
                ToolBuild aggregate;aggregate.topology_history_complete=true;BRep_Builder seed_builder;
                TopoDS_Compound seed_shapes,fixed_shapes;seed_builder.MakeCompound(seed_shapes);seed_builder.MakeCompound(fixed_shapes);
                bool has_fixed=false;
                std::set<std::string> source_ids;
                std::vector<PatternRecipe> replay_definitions;
                size_t replay_steps=0;
                for(const auto& source:sources){
                if(!source_ids.insert(source.feature_id).second)throw std::invalid_argument("PATTERN_SEED_DUPLICATE");
                auto spec=pattern_spec;spec.pattern_source_feature_id=source.feature_id;spec.pattern_source_kind=source.source_kind;spec.pattern_start_feature_id=source.start_feature_id;
                ToolBuild resolved;
                if(source.source_kind=="FEATURE_REEXECUTION") {
                    const auto end=specs.begin()+spec_index;
                    const auto find_stage=[&](const std::string& id){return std::find_if(specs.begin(),end,[&](const auto& f){return f.feature_id==id;});};
                    const auto first=find_stage(source.start_feature_id.empty()?source.feature_id:source.start_feature_id);
                    const auto last=find_stage(source.feature_id);
                    if(first==end||last==end||last<first||!reexecution_generator(first->generator)||first->body_id!=spec.body_id||(first->body_operation=="REMOVE"?"REMOVE":"ADD")!=spec.body_operation||first->body_operation=="INTERSECT")throw std::invalid_argument("PATTERN_REEXECUTION_SOURCE_INVALID");
                    PatternRecipe recipe{&*first};
                    for(auto it=first+1;it<=last;++it){
                        if(it->body_id!=spec.body_id || (it->generator!="FILLET" && it->generator!="CHAMFER" && it->generator!="DRAFT"))throw std::invalid_argument("PATTERN_RANGE_REEXECUTION_UNSUPPORTED");
                        recipe.push_back(&*it);
                    }
                    replay_steps+=recipe.size();
                    replay_definitions.push_back(std::move(recipe));continue;
                }
                const auto& stages = spec.pattern_source_kind == "GENERATOR_TOOL" ? pattern_tools : pattern_bodies;
                if (spec.pattern_source_kind != "GENERATOR_TOOL" && spec.pattern_source_kind != "BODY_STAGE" && spec.pattern_source_kind != "FEATURE_DELTA")
                    throw std::invalid_argument("PATTERN_SOURCE_KIND_INVALID");
                const auto found = stages.find(spec.pattern_source_feature_id);
                if (found == stages.end()) throw std::invalid_argument("PATTERN_SOURCE_STAGE_UNAVAILABLE");
                if (spec.pattern_source_kind == "FEATURE_DELTA") {
                    const auto base = pattern_range_bases.find(spec.pattern_start_feature_id);
                    if (base == pattern_range_bases.end())
                        throw std::invalid_argument("PATTERN_RANGE_INVALID");
                    bool inside = false, ended = false;
                    for (const auto& member : specs) {
                        if (member.feature_id == spec.pattern_start_feature_id) {
                            inside = true;
                            const auto operation=member.body_operation=="REMOVE"?"REMOVE":"ADD";
                            if (!material_range_start(member) || spec.body_operation!=operation)
                                throw std::invalid_argument("PATTERN_RANGE_INVALID");
                        }
                        if (inside && member.feature_id != spec.pattern_start_feature_id &&
                            member.generator != "FILLET" && member.generator != "CHAMFER" && member.generator != "DRAFT")
                            throw std::invalid_argument("PATTERN_RANGE_REEXECUTION_UNSUPPORTED");
                        if (inside && member.feature_id == spec.pattern_source_feature_id) { ended = true; break; }
                    }
                    if (!ended) throw std::invalid_argument("PATTERN_RANGE_INVALID");
                    resolved=material_range_tool(*base->second,*found->second,spec.body_operation,spec.pattern_start_feature_id);
                } else resolved=*found->second;
                if (resolved.through_holes.empty()) {
                    seed_builder.Add(fixed_shapes,resolved.shape);has_fixed=true;
                    aggregate.fixed_named.insert(aggregate.fixed_named.end(),resolved.named.begin(),resolved.named.end());
                } else {
                    if (!resolved.fixed_shape.IsNull()) {seed_builder.Add(fixed_shapes,resolved.fixed_shape);has_fixed=true;}
                    aggregate.fixed_named.insert(aggregate.fixed_named.end(),resolved.fixed_named.begin(),resolved.fixed_named.end());
                    aggregate.through_holes.insert(aggregate.through_holes.end(),resolved.through_holes.begin(),resolved.through_holes.end());
                }
                aggregate.private_boolean |= resolved.private_boolean;
                seed_builder.Add(seed_shapes,resolved.shape);
                aggregate.named.insert(aggregate.named.end(),resolved.named.begin(),resolved.named.end());
                aggregate.topology_history_complete=aggregate.topology_history_complete&&resolved.topology_history_complete;
                }
                aggregate.shape=seed_shapes;
                if (has_fixed) aggregate.fixed_shape=fixed_shapes;
                tool=make_pattern_tool(aggregate,pattern_spec,pattern_stock);
                stats.generator_calls+=tool.through_holes.size();
                if(replay_steps*(pattern_spec.pattern_placements.size()-1)>1024)throw std::invalid_argument("PATTERN_REEXECUTION_BUDGET");
                for(const auto& recipe:replay_definitions)for(const auto& member:pattern_spec.pattern_placements) {
                    if(!member.slot)continue;check_cancel();
                    const auto& source=*recipe.front();
                    auto definition=reexecution_definition(source,pattern_spec,member);
                    ToolBuild part;
                    try {
                        if (recipe.size() > 1)
                            part = replay_modified_member(recipe, definition, pattern_spec, member,
                                                          pattern_stock, pattern_names, runtime, facts);
                        else
                            part = build_generator_tool(definition,pattern_stock,pattern_names,&runtime);
                        TopTools_ListOfShape members,targets;members.Append(part.shape);targets.Append(pattern_stock);
                        if(pattern_spec.body_operation=="REMOVE"){BRepAlgoAPI_Common common;common.SetArguments(members);common.SetTools(targets);common.SetNonDestructive(Standard_True);common.Build();if(!common.IsDone()||!has_material(common.Shape()))throw std::invalid_argument("PATTERN_MEMBER_NO_MATERIAL_INTERSECTION");}
                        else {BRepAlgoAPI_Cut added;added.SetArguments(members);added.SetTools(targets);added.SetNonDestructive(Standard_True);added.Build();if(!added.IsDone()||!has_material(added.Shape()))throw std::invalid_argument("PATTERN_MEMBER_NO_MATERIAL_CHANGE");}
                    }
                    catch(const std::exception& error){check_cancel();throw std::invalid_argument("PATTERN_MEMBER_FAILED:"+std::to_string(member.slot)+":"+source.feature_id+":"+error.what());}
                    ++stats.generator_calls;
                    validate_body_solid_set(part.shape);auto closure=complete_boolean_topology_naming(part.shape,part.named,definition.feature_id);part.generated.insert(part.generated.end(),closure.begin(),closure.end());
                    if(recipe.size()==1)part=name_reexecution_member(std::move(part),pattern_spec,member,source.feature_id);
                    tool.private_boolean |= part.private_boolean;
                    if(tool.named.size()+part.named.size()>100000)throw std::invalid_argument("PATTERN_TOPOLOGY_BUDGET");
                    seed_builder.Add(tool.shape,part.shape);
                    if(tool.fixed_shape.IsNull()){TopoDS_Compound fixed;seed_builder.MakeCompound(fixed);tool.fixed_shape=fixed;}
                    seed_builder.Add(tool.fixed_shape,part.shape);tool.fixed_named.insert(tool.fixed_named.end(),part.named.begin(),part.named.end());
                    tool.named.insert(tool.named.end(),part.named.begin(),part.named.end());tool.generated.insert(tool.generated.end(),part.generated.begin(),part.generated.end());
                }
            } else if (spec.generator == "BOOLEAN" || split_output || pattern_output) {
                if ((pattern_output ? spec.tools.size()!=1 : split_output ? !result.IsNull() || spec.tools.size() != 1 : result.IsNull()) || spec.tools.empty() || spec.tools.size() > 32 ||
                    (spec.body_operation == "INTERSECT" && spec.tools.size() != 1))
                    throw std::invalid_argument("INVALID_BOOLEAN_INPUT");
                tool.feature_id = spec.feature_id;
                for (const auto& source : spec.tools) {
                    if (source.body_id == spec.body_id ||
                        source.geometry_id !=
                            make_geometry_id(std::string(source.brep.begin(), source.brep.end())))
                        throw std::invalid_argument("BOOLEAN_TOOL_SNAPSHOT_MISMATCH");
                    const auto shape = impl_->find(loadBrepr(source.brep));
                    validate_body_solid_set(shape);
                    TopTools_IndexedMapOfShape faces, edges, vertices;
                    TopExp::MapShapes(shape, TopAbs_FACE, faces);
                    TopExp::MapShapes(shape, TopAbs_EDGE, edges);
                    TopExp::MapShapes(shape, TopAbs_VERTEX, vertices);
                    if (source.topology.size() !=
                        static_cast<std::size_t>(faces.Extent() + edges.Extent() +
                                                 vertices.Extent()))
                        throw std::invalid_argument("BOOLEAN_TOOL_NAMING_INCOMPLETE");
                    std::unordered_set<std::string> locators, refs;
                    for (const auto& output : source.topology) {
                        const auto& map = output.type == TopologyType::FACE   ? faces
                                          : output.type == TopologyType::EDGE ? edges
                                                                              : vertices;
                        SemanticTopologyRef upstream{output.feature_id, output.output_slot,
                                                     output.source_ids};
                        if (output.local_id == 0 ||
                            output.local_id > static_cast<unsigned>(map.Extent()) ||
                            !locators
                                 .insert(std::to_string(static_cast<int>(output.type)) + "/" +
                                         std::to_string(output.local_id))
                                 .second ||
                            !refs.insert(ref_key(upstream)).second)
                            throw std::invalid_argument("BOOLEAN_TOOL_NAMING_INVALID");
                        const auto suffix =
                            make_geometry_id(source.body_id + "/" + ref_key(upstream)).substr(7);
                        tool.region_named.push_back({upstream,map(static_cast<int>(output.local_id))});
                        append_generated(tool, upstream,
                                         {spec.feature_id,
                                          "TOOL_TOPOLOGY/" + suffix,
                                          {source.body_id, source.feature_id}},
                                         map(static_cast<int>(output.local_id)));
                    }
                    if (tool.shape.IsNull())
                        tool.shape = shape;
                    else {
                        BRepAlgoAPI_Fuse combine;
                        combine.SetNonDestructive(Standard_True);
                        TopTools_ListOfShape arguments,tools;arguments.Append(tool.shape);tools.Append(shape);
                        combine.SetArguments(arguments);combine.SetTools(tools);combine.Build();
                        if (!combine.IsDone())
                            throw std::runtime_error("BOOLEAN_TOOL_UNION_FAILED");
                        tool.named = map_named_shapes(tool.named, combine, combine.Shape());
                        tool.shape = combine.Shape();
                    }
                }
            } else if ((spec.generator == "SECTION_SOLID" || spec.generator == "CYLINDRICAL_WRAP" || spec.generator == "THICKEN" || spec.generator == "CLOSE_SURFACE" || spec.generator == "MOVE_PLANAR_FACE" || spec.generator == "RESIZE_BORE" || spec.generator == "RESIZE_SHAFT" || spec.generator == "TRANSLATE_FACE" || spec.generator == "ROTATE_FACE")) {
                if(!spec.geometry_generator || spec.geometry_generator->operation!=spec.generator || spec.geometry_generator->feature_id!=spec.feature_id)
                    throw std::invalid_argument("THICKEN_DEFINITION_REQUIRED");
                tool = build_geometry_body_tool(spec, runtime, facts);
            } else if (spec.generator == "SWEEP") {
                tool=build_generator_tool(spec,input_shape,input_named,&runtime);
            } else if (spec.generator == "LOFT") {
                tool = build_generator_tool(spec,input_shape,input_named,&runtime);
            } else if (spec.generator=="HOLE") {
                tool=build_generator_tool(spec,input_shape,input_named,&runtime);
                if (spec.extent=="THROUGH_ALL") tool.through_holes.push_back({spec,{}});
            } else {
                tool = build_generator_tool(spec,input_shape,input_named,&runtime);
            }
            topology_history_complete = topology_history_complete && tool.topology_history_complete;
            const bool reusable_tool = !modifier && !split_owner && !split_output && spec.generator!="BOOLEAN" && !pattern_output &&
                (spec.opposite_extent.empty() || spec.opposite_extent=="FINITE") && spec.extent!="TO_PLANE" && spec.extent!="TO_NEXT" && spec.extent!="TO_LAST" && spec.extent!="TO_SURFACE" && (spec.extent!="THROUGH_ALL" || spec.generator=="HOLE") &&
                (spec.generator!="HOLE" || spec.extent=="BLIND" || spec.extent=="THROUGH_ALL") && !tool.shape.IsNull();
            if (required_pattern_tools.count(spec.feature_id) && !reusable_tool)
                throw std::invalid_argument("PATTERN_INDEPENDENT_TOOL_UNAVAILABLE");
            if (reusable_tool) {
                validate_body_solid_set(tool.shape);
                auto closure = complete_boolean_topology_naming(tool.shape, tool.named, spec.feature_id);
                tool.generated.insert(tool.generated.end(), closure.begin(), closure.end());
                // Retain the independently constructed tool only when a
                // pattern or a future runtime checkpoint can use it.
                if (cache_stages || required_pattern_tools.count(spec.feature_id))
                    pattern_tools.emplace(spec.feature_id, freeze_tool(tool));
            }
            const auto apply_private_pattern = [&]() {
                // Coincident forward/reverse Hole walls can make OCCT attach
                // new pcurves to argument edges even in NonDestructive mode.
                // Neither cancelled previews nor later cuts may mutate a stage
                // or an independently retained tool checkpoint.
                BRepBuilderAPI_Copy body_copy(result,Standard_True,Standard_False);
                BRepBuilderAPI_Copy tool_copy(tool.shape,Standard_True,Standard_False);
                const auto body_names=map_named_shapes(live_named,body_copy,body_copy.Shape());
                auto private_tool=tool;
                private_tool.shape=tool_copy.Shape();
                private_tool.named=map_named_shapes(tool.named,tool_copy,private_tool.shape);
                auto operation=apply_body_operation(body_copy.Shape(),body_names,private_tool,spec.body_operation);
                TopTools_IndexedMapOfShape members;TopExp::MapShapes(operation.shape,members);
                for(const auto& source:body_names)
                    if(members.Contains(source.shape))operation.unchanged.push_back(source);
                return operation;
            };
            if(modifier)++stats.modifier_calls;
            else ++stats.body_operation_calls;
            const auto operation_started = std::chrono::steady_clock::now();
            stats.generator_prepare_ms += std::chrono::duration<double,std::milli>(operation_started-exact_started).count();
            auto operation = spec.generator == "SOLID_PATTERN" && tool.shape.IsNull()
                ? BodyOperationResult{result,live_named,{}, {}}
                : spec.generator=="SOLID_PATTERN" && spec.pattern_result_mode=="MEMBER_TOOLS" ? BodyOperationResult{tool.shape,tool.named,{}, {}}
                : spec.generator=="BOOLEAN" && spec.explicit_boolean_regions
                    ? assemble_boolean_regions(*impl_->boolean_partition(result,live_named,tool.shape,tool.region_named),result,live_named,tool,spec)
                : spec.generator=="SOLID_PATTERN" && (tool.private_boolean || !tool.through_holes.empty()) ? apply_private_pattern()
                : split_owner ? split_body_stage(result,live_named,spec,live_named)
                : split_output ? split_body_stage(tool.shape,tool.named,spec,tool.region_named)
                : modifier ? apply_local_modifier(result, live_named, spec, &facts)
                : result.IsNull() && (spec.generator == "LINEAR_EXTRUDE" || spec.generator == "REVOLVE" || spec.generator.empty()) &&
                  (spec.body_operation.empty() || spec.body_operation == "ADD" || spec.body_operation == "NEW_BODY")
                    ? unify_faces(tool.shape, tool.named, spec.feature_id, &facts, true)
                    : apply_body_operation(result, live_named, tool, spec.body_operation, spec.generator == "LOFT", &facts);
            stats.body_operation_ms += std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-operation_started).count();
            result = operation.shape;
            result_validated=operation.validated;
            if(!result_validated) {
                validate_body_solid_set(result,&facts);
                result_validated=true;
            }
            const auto snapshot_started = std::chrono::steady_clock::now();
            result_id = impl_->store(result);
            const auto correspondence_started = std::chrono::steady_clock::now();
            stats.brep_snapshot_ms += std::chrono::duration<double,std::milli>(correspondence_started-snapshot_started).count();
            impl_->shapes.at(result_id).validated=result_validated;
            // Only real unchanged-copy history grants correspondence. A stable
            // semantic ref by itself is insufficient: modified faces often retain
            // the same ref and must recompute their geometry evidence and mesh.
            TopTools_IndexedMapOfShape survivor_members;TopExp::MapShapes(result,survivor_members);
            for(const auto& source:input_named)if(survivor_members.Contains(source.shape))operation.unchanged.push_back(source);
            detail::MeshReuse::Correspondence survivors;
            const detail::SemanticRefIndex<NamedShape> input_index(input_named,[](const auto& value)->const auto&{return value.ref;});
            // Request-local indices into immutable input_named. Zero means no
            // image yet; -1 excludes a survivor or an ambiguous continuation.
            std::vector<int> candidate_ids(input_named.size());
            for(const auto& unchanged:operation.unchanged) {
                const auto& previous=input_index.all(unchanged.ref);
                if (previous.size() != 1) continue;
                candidate_ids[previous.front() - input_named.data()] = -1;
                if (previous.front()->shape.ShapeType() != unchanged.shape.ShapeType()) continue;
                const auto& before=previous.front()->shape;
                if(before.Location()!=unchanged.shape.Location() ||
                   (before.ShapeType()==TopAbs_FACE&&before.Orientation()!=unchanged.shape.Orientation()))continue;
                survivors.emplace_back(before,unchanged.shape);
                const auto known=facts.named.find(before);
                if(known!=facts.named.end())facts.named.insert_or_assign(unchanged.shape,known->second);
                if(before.ShapeType()==TopAbs_FACE) {
                    const auto raw=facts.faces.find(before);
                    if(raw!=facts.faces.end())facts.faces.insert_or_assign(unchanged.shape,raw->second);
                }
            }
            // Some native builders rebuild a TFace solely to update tolerance
            // records. A one-to-one typed history continuation may also reuse
            // geometry when its complete support/trim evidence is exactly equal.
            // Stable refs alone never grant this certificate.
            for (const auto& image : operation.named) {
                const auto& sources = input_index.all(image.ref);
                if (sources.size() != 1 || sources.front()->shape.ShapeType() != image.shape.ShapeType())
                    continue;
                auto& candidate = candidate_ids[sources.front() - input_named.data()];
                if (candidate < 0) continue;
                const int member = survivor_members.FindIndex(image.shape);
                if (member) candidate = !candidate || candidate == member ? member : -1;
            }
            for (std::size_t i = 0; i < candidate_ids.size(); ++i) {
                if (candidate_ids[i] <= 0) continue;
                const auto& source = input_named[i];
                const auto known = facts.named.find(source.shape);
                if (known == facts.named.end() || known->second.ref != ref_key(source.ref)) continue;
                const auto& target = survivor_members(candidate_ids[i]);
                if(source.shape.Location()!=target.Location()||(target.ShapeType()==TopAbs_FACE&&source.shape.Orientation()!=target.Orientation()))continue;
                auto evidence=topology_evidence(target,&facts);append_semantic_role(evidence,source.ref,persistent_topology_type(target));
                if(evidence.evidence_digest!=known->second.value->evidence_digest)continue;
                survivors.emplace_back(source.shape,target);operation.unchanged.push_back({source.ref,target});
                facts.named.insert_or_assign(target,known->second);
            }
            impl_->mesh_reuse.inherit(survivors,input_id,input_shape,result_id,result);

            stats.correspondence_ms += std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-correspondence_started).count();
            stats.exact_ms+=std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-exact_started).count();
            const auto naming_started=std::chrono::steady_clock::now();
            TopTools_IndexedMapOfShape final_faces;
            TopTools_IndexedMapOfShape final_edges;
            TopTools_IndexedMapOfShape final_vertices;
            TopExp::MapShapes(result, TopAbs_FACE, final_faces);
            TopExp::MapShapes(result, TopAbs_EDGE, final_edges);
            TopExp::MapShapes(result, TopAbs_VERTEX, final_vertices);
            struct OutputGroup {
                TopoDS_Shape shape;
                std::vector<SemanticTopologyRef> sources;
                std::string first_source_key;
            };
            std::vector<OutputGroup> groups;
            TopTools_IndexedMapOfShape group_shapes;
            for (const auto& mapped : operation.named) {
                const int located=group_shapes.FindIndex(mapped.shape);
                if (!located) {
                    group_shapes.Add(mapped.shape);
                    groups.push_back({mapped.shape, {mapped.ref}, {}});
                } else {
                    auto& group=groups[static_cast<std::size_t>(located)-1];
                    if (std::none_of(
                               group.sources.begin(), group.sources.end(),
                               [&](const auto& ref) { return same_ref(ref, mapped.ref); })) {
                        group.sources.push_back(mapped.ref);
                    }
                }
            }
            std::vector<std::pair<SemanticTopologyOutput, TopoDS_Shape>> outputs;
            for (auto& group : groups) {
                // OCCT history uses IsSame identity, which ignores orientation.
                // Generated/tool faces can have the opposite orientation from the
                // face occurrence in the final solid (notably caps and cut walls).
                if (group.shape.ShapeType() == TopAbs_FACE) {
                    const int index = final_faces.FindIndex(group.shape);
                    if (index <= 0)
                        throw std::runtime_error("TOPOLOGY_HISTORY_DANGLING_RESULT");
                    group.shape = final_faces(index);
                }
                sort_refs(group.sources);
                group.first_source_key = ref_key(group.sources.front());
            }
            std::sort(groups.begin(), groups.end(), [&](const auto& left, const auto& right) {
                if (left.first_source_key != right.first_source_key)
                    return left.first_source_key < right.first_source_key;
                return topology_evidence(left.shape, &facts).evidence_digest <
                       topology_evidence(right.shape, &facts).evidence_digest;
            });
            // Every mapped source appears in a final group. This index also
            // answers the live/deleted query without another image table.
            std::unordered_map<std::reference_wrapper<const SemanticTopologyRef>, std::size_t,
                               detail::SemanticRefHash, detail::SemanticRefEqual> source_counts;
            source_counts.reserve(operation.named.size());
            for (const auto& group : groups)
                for (const auto& source : group.sources)
                    ++source_counts[source];
            std::unordered_map<std::string, std::size_t> merged_counts, merged_indices;
            std::unordered_set<std::string> merged_evidence;
            for (const auto& group : groups)
                if (group.sources.size() > 1) {
                    std::string key;
                    for (const auto& source : group.sources)
                        key += ref_key(source) + std::string(1, '\0');
                    ++merged_counts[key];
                    if (!merged_evidence
                             .insert(key + "/" + topology_evidence(group.shape, &facts).evidence_digest)
                             .second)
                        throw std::runtime_error("TOPOLOGY_HISTORY_MERGE_SPLIT_AMBIGUOUS");
                }
            std::unordered_map<std::string, std::size_t> split_indices;
            FeatureResult feature;
            feature.feature_id = spec.feature_id;
            feature.body_id = spec.body_id;
            feature.input_feature_id = spec.input_feature_id;
            feature.profile_feature_id = spec.profile_feature_id;
            feature.result_geometry_id = result_id;
            feature.topology_history_complete = topology_history_complete;
            feature.diagnostics = tool.diagnostics;
            feature.diagnostics.insert(feature.diagnostics.end(), operation.diagnostics.begin(),
                                       operation.diagnostics.end());
            if (!base_brep.empty() && input_named.empty()) {
                feature.topology_history_complete = false;
                topology_history_complete = false;
                feature.diagnostics.push_back("TOPOLOGY_HISTORY_UNNAMED_BASE");
            } else if (!feature.topology_history_complete && tool.topology_history_complete) {
                feature.diagnostics.push_back("TOPOLOGY_HISTORY_INCOMPLETE_INPUT");
            }
            feature.topology_history.feature_id = spec.feature_id;
            feature.topology_history.input_geometry_id = input_id;
            feature.topology_history.result_geometry_id = result_id;
            feature.topology_history.policy_digest = topology_policy_digest();
            const detail::SemanticRefIndex<NamedShape> unchanged(operation.unchanged,[](const auto& value)->const auto&{return value.ref;});
            const detail::SemanticRefIndex<TopologyLineage> generated_index(tool.generated,[](const auto& value)->const auto&{return value.result;});
            const detail::SemanticRefIndex<TopologyLineage> derived_index(operation.derived,[](const auto& value)->const auto&{return value.result;});
            for (const auto& group : groups) {
                SemanticTopologyRef output_ref;
                TopologyLineageKind kind = TopologyLineageKind::modified;
                if (group.sources.size() > 1U) {
                    std::ostringstream merged;
                    for (const auto& source : group.sources)
                        merged << ref_key(source) << '\0';
                    const auto merged_digest = make_geometry_id(merged.str());
                    std::vector<std::string> source_ids;
                    for (const auto& source : group.sources) {
                        source_ids.push_back(source.feature_id + "/" + source.output_slot);
                        source_ids.insert(source_ids.end(), source.source_ids.begin(),
                                          source.source_ids.end());
                    }
                    std::sort(source_ids.begin(), source_ids.end());
                    source_ids.erase(std::unique(source_ids.begin(), source_ids.end()),
                                     source_ids.end());
                    auto slot = "MERGED_FROM/" + merged_digest.substr(7);
                    if (merged_counts[merged.str()] > 1)
                        slot += "/SPLIT/" + std::to_string(++merged_indices[merged.str()]);
                    output_ref = {spec.feature_id, slot, source_ids};
                    kind = TopologyLineageKind::merged;
                } else {
                    const auto& source = group.sources.front();
                    if (source_counts.at(source) > 1U) {
                        output_ref = {spec.feature_id,
                                      "SPLIT_FROM/" + source.feature_id + "/" + source.output_slot +
                                          "/" + std::to_string(++split_indices[ref_key(source)]),
                                      source.source_ids};
                        kind = TopologyLineageKind::split;
                    } else {
                        output_ref = source;
                        const auto* original = input_index.first(source);
                        const auto& private_survivors=unchanged.all(source);
                        if (original &&
                            (original->shape.IsSame(group.shape) ||
                             std::any_of(private_survivors.begin(), private_survivors.end(),
                                 [&](const NamedShape* value) {
                                     return value->shape.IsSame(group.shape);
                                 })))
                            kind = TopologyLineageKind::unchanged;
                        else if (source.feature_id == spec.feature_id)
                            kind = TopologyLineageKind::generated;
                        // Draft transforms a selected face instead of generating
                        // a new fillet face. Attribute that actual angle face to
                        // Draft while retaining typed Modified continuation for
                        // existing supports; do not claim neighboring boundaries.
                        if (spec.generator == "DRAFT" && kind == TopologyLineageKind::modified &&
                            group.shape.ShapeType() == TopAbs_FACE &&
                            std::any_of(spec.selections.begin(), spec.selections.end(), [&](const auto& pick) {
                                return same_ref(source, {pick.feature_id, pick.output_slot, pick.source_ids});
                            }))
                            output_ref = {spec.feature_id, "DRAFTED_FROM/" + make_geometry_id(ref_key(source)).substr(7),
                                          {source.feature_id, source.output_slot}};

                    }
                }
                int local_id = 0;
                switch (group.shape.ShapeType()) {
                    case TopAbs_FACE:
                        local_id = final_faces.FindIndex(group.shape);
                        break;
                    case TopAbs_EDGE:
                        local_id = final_edges.FindIndex(group.shape);
                        break;
                    case TopAbs_VERTEX:
                        local_id = final_vertices.FindIndex(group.shape);
                        break;
                    default:
                        break;
                }
                if (local_id <= 0)
                    throw std::runtime_error("TOPOLOGY_HISTORY_DANGLING_RESULT");
                check_cancel();
                const auto output_type = persistent_topology_type(group.shape);
                auto evidence = named_evidence(group.shape,output_ref,output_type,facts);
                outputs.push_back(
                    {{output_ref, output_type, static_cast<std::uint64_t>(local_id), evidence},
                     group.shape});
                std::vector<SemanticTopologyRef> lineage_sources = group.sources;
                if (kind == TopologyLineageKind::generated && group.sources.size() == 1U) {
                    const auto* generated=generated_index.first(group.sources.front());
                    const auto* derived=derived_index.first(group.sources.front());
                    if (generated)
                        lineage_sources = generated->sources;
                    else if (derived)
                        lineage_sources = derived->sources;
                }
                if (spec.generator == "LOFT") {
                    // Unlike sections split one circle into several side faces.
                    // Preserve every actual section-edge source, including when
                    // several generated references name the same resulting face.
                    std::vector<SemanticTopologyRef> section_sources;
                    for (const auto& source : group.sources) {
                        bool found = false;
                        for (const auto* generated : generated_index.all(source)) {
                            section_sources.insert(section_sources.end(), generated->sources.begin(), generated->sources.end());
                            found = true;
                        }
                        if (!found) section_sources.push_back(source);
                    }
                    sort_refs(section_sources);
                    lineage_sources = section_sources;
                }
                feature.topology_history.lineage.push_back(
                    {std::move(lineage_sources), output_ref, kind, feature.topology_history_complete ? SelectionEvidence{} : std::move(evidence)});
                if (kind == TopologyLineageKind::split) {
                    auto ambiguity = std::find_if(feature.topology_history.ambiguous.begin(),
                                                  feature.topology_history.ambiguous.end(),
                                                  [&](const AmbiguousLineage& value) {
                                                      return value.sources.size() == 1U &&
                                                             same_ref(value.sources.front(),
                                                                      group.sources.front());
                                                  });
                    if (ambiguity == feature.topology_history.ambiguous.end()) {
                        feature.topology_history.ambiguous.push_back(
                            {{group.sources.front()}, {output_ref}, "TOPOLOGY_SPLIT_AMBIGUOUS"});
                    } else {
                        ambiguity->candidates.push_back(output_ref);
                    }
                }
            }
            std::vector<NamedShape> adjacency_shapes;
            std::vector<std::string> output_keys;
            std::unordered_map<std::string, std::size_t> first_row;
            output_keys.reserve(outputs.size());
            adjacency_shapes.reserve(outputs.size());
            first_row.reserve(outputs.size());
            for (const auto& output : outputs) {
                output_keys.push_back(ref_key(output.first.semantic_ref));
                first_row.emplace(output_keys.back(), adjacency_shapes.size());
                adjacency_shapes.push_back({output.first.semantic_ref, output.second});
            }
            const bool aligned = first_row.size() == outputs.size();
            if (!aligned && feature.topology_history_complete)
                throw std::runtime_error("TOPOLOGY_HISTORY_DUPLICATE_SEMANTIC_REF");
            const auto adjacency_started=std::chrono::steady_clock::now();
            auto adjacency = indexed_adjacency(adjacency_shapes);
            stats.adjacency_ms+=std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-adjacency_started).count();
            for (std::size_t left = 0; left < outputs.size(); ++left) {
                check_cancel();
                auto& neighbors = adjacency[left];
                std::sort(neighbors.begin(), neighbors.end(), [&](auto a, auto b) { return output_keys[a] < output_keys[b]; });
                auto& evidence = outputs[left].first.evidence;
                evidence.adjacent.reserve(neighbors.size());
                for (auto right : neighbors) {
                    const auto& ref = outputs[right].first.semantic_ref;
                    if (aligned || evidence.adjacent.empty() || !same_ref(evidence.adjacent.back(), ref))
                        evidence.adjacent.push_back(ref);
                }
                if (aligned)
                    feature.topology_history.lineage[left].evidence = std::move(evidence);
                else
                    feature.topology_history.lineage[first_row.at(output_keys[left])].evidence = evidence;
            }
            const auto record_deleted = [&](const auto& sources) {
                for (const auto& source : sources) {
                    if (source_counts.count(source.ref)) continue;
                    auto evidence = named_evidence(source.shape,source.ref,persistent_topology_type(source.shape),facts);
                    feature.topology_history.deleted.push_back(
                        {source.ref, "OCCT_IS_DELETED_OR_OUTSIDE_RESULT", std::move(evidence)});
                }
            };
            record_deleted(input_named);
            record_deleted(tool.named);
            for (const auto& tombstone : feature.topology_history.deleted) {
                if (first_row.count(ref_key(tombstone.source)))
                    throw std::runtime_error("TOPOLOGY_HISTORY_LIVE_TOMBSTONE_CONFLICT");
            }
            if (feature.topology_history_complete) {
                const auto final_count = static_cast<std::size_t>(
                    final_faces.Extent() + final_edges.Extent() + final_vertices.Extent());
                if (outputs.size() != final_count) {
                    const auto output_count = [&](const PersistentTopologyType type) {
                        return std::count_if(
                            outputs.begin(), outputs.end(),
                            [&](const auto& output) { return output.first.topology_type == type; });
                    };
                    std::ostringstream diagnostic;
                    diagnostic << "TOPOLOGY_HISTORY_INCOMPLETE_FINAL_SHAPE:faces="
                               << output_count(PersistentTopologyType::face) << '/'
                               << final_faces.Extent()
                               << ",edges=" << output_count(PersistentTopologyType::edge) << '/'
                               << final_edges.Extent()
                               << ",vertices=" << output_count(PersistentTopologyType::vertex)
                               << '/' << final_vertices.Extent();
                    throw std::runtime_error(diagnostic.str());
                }
                // Each group was indexed by a unique final TShape; the complete count
                // and one lineage per semantic output prove coverage without sorting
                // two additional arrays of formatted locator and reference strings.
                for (const auto& output : outputs) {
                    if (output.first.local_id == 0U ||
                        output.first.topology_type == PersistentTopologyType::unspecified)
                        throw std::runtime_error("TOPOLOGY_HISTORY_INVALID_LOCAL_ID");
                }
            }
            feature.topology_history.evidence_digest =
                topology_history_digest(feature.topology_history);
            std::vector<LineageOutputLocator> locators;
            if (aligned) locators.reserve(outputs.size());
            live_named = std::move(adjacency_shapes);
            for (auto& output : outputs) {
                if (aligned) locators.push_back({output.first.topology_type, output.first.local_id});
                else feature.semantic_outputs.push_back(std::move(output.first));
            }
            if (cache_stages || required_pattern_bodies.count(spec.feature_id)) {
                ToolBuild stage;
                stage.shape=result; stage.named=live_named; stage.feature_id=spec.feature_id;
                stage.topology_history_complete=topology_history_complete;
                pattern_bodies.emplace(spec.feature_id,freeze_tool(std::move(stage)));
            }
            evaluation.feature_results.push_back(std::move(feature), aligned ? &locators : nullptr);
            // Borrow the new immutable tip rather than accumulating a map of
            // every historical face. All later private-copy descendants can
            // carry these facts through the same verified survivor contract.
            facts.named.clear();facts.faces.clear();
            if (aligned) {
                std::size_t index = 0;
                evaluation.feature_results.frozen(evaluation.feature_results.size()-1)->visit_outputs([&](auto, auto, const auto&, const auto& evidence) {
                    facts.named.emplace(live_named[index].shape, ShapeFacts::NamedEvidence{std::move(output_keys[index]), &evidence});
                    ++index;
                });
            } else {
                std::unordered_map<std::string,const SelectionEvidence*> tip_evidence;
                evaluation.feature_results.frozen(evaluation.feature_results.size()-1)->visit_outputs([&](auto,auto,const auto& ref,const auto& evidence){
                    tip_evidence.emplace(ref_key(ref),&evidence);
                });
                for(const auto& named:live_named) {
                    const auto found=tip_evidence.find(ref_key(named.ref));
                    if(found!=tip_evidence.end()) {
                        facts.named.emplace(named.shape,ShapeFacts::NamedEvidence{found->first,found->second});
                    }
                }
            }
            stats.naming_ms+=std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-naming_started).count();
            ++stats.stages_executed;stats.executed_feature_ids.push_back(spec.feature_id);
            stats.stages.push_back({spec.feature_id,runtime.stage_keys.size()==specs.size()?runtime.stage_keys[spec_index]:"",result_id,false});
            check_cancel();
            if(cache_stages) {
                auto stage=std::make_shared<Impl::Stage>();
                stage->shape=result;stage->geometry_id=result_id;stage->named=live_named;
                history=FeatureHistory::append(history,evaluation.feature_results.frozen(evaluation.feature_results.size()-1),evaluation.feature_results.frozen(evaluation.feature_results.size()-1)->charged_bytes());
                stage->history=history;stage->history_complete=topology_history_complete;
                stage->tools=pattern_tools;stage->bodies=pattern_bodies;stage->bases=pattern_range_bases;
                stage->pattern_context_complete=!runtime.continuation&&(!restored||restored->pattern_context_complete);
                const auto accounting_begin=std::chrono::steady_clock::now();
                // Reuse measured immutable roots, charging shared roots once
                // per checkpoint. Per-root sums conservatively overcount shared
                // descendants, rather than serializing a complete union again.
                TopTools_IndexedMapOfShape retained_shapes;
                size_t retained_bytes=0;
                const auto retain=[&](const TopoDS_Shape& shape){if(!shape.IsNull()&&!retained_shapes.Contains(shape)){
                    retained_shapes.Add(shape);retained_bytes+=shape_charge(shape);
                }};
                retain(stage->shape);
                const auto retain_tool=[&](const ToolBuild& cached_tool){
                    if(cached_tool.shape.IsNull()||retained_shapes.Contains(cached_tool.shape))return;
                    retained_shapes.Add(cached_tool.shape);retained_bytes+=cached_tool.retained_charge;
                };
                for(const auto& entry:stage->bodies)retain_tool(*entry.second);
                for(const auto& entry:stage->tools)retain_tool(*entry.second);
                for(const auto& entry:stage->bases)retain_tool(*entry.second);
                stage->bytes=sizeof(Impl::Stage)+retained_bytes+(stage->history?stage->history->bytes:0);
                for(const auto& entry:stage->bodies) {
                    stage->bytes+=entry.second->named.size()*sizeof(NamedShape);
                }
                for (const auto& entry:stage->bases)
                    stage->bytes+=entry.second->named.size()*sizeof(NamedShape);
                for (const auto& entry:stage->tools)
                    for (const auto& recipe:entry.second->through_holes)
                        stage->bytes+=sizeof(ThroughHoleTool)+sizeof(ProfileCurveSpec)*4+
                                      recipe.copies.size()*(sizeof(HoleToolCopy)+128);
                stage->compact_bytes=sizeof(Impl::Stage)+impl_->shapes.at(result_id).brep->capacity()*16;
                stage->compact_bytes+=stage->history?stage->history->bytes:0;
                stage->compact_bytes+=stage->named.size()*sizeof(NamedShape);
                const auto predecessor=spec_index?impl_->stages.find(runtime.stage_keys[spec_index-1]):impl_->stages.end();
                const auto predecessor_bytes=predecessor==impl_->stages.end()?0:Impl::private_stage_bytes(*predecessor->second);
                const bool preserve_predecessor=stage->bytes+predecessor_bytes>impl_->stage_budget;
                if(!stage->pattern_context_complete || ((stage->bytes>impl_->stage_budget||preserve_predecessor) && !needs_pattern_context[spec_index+1])) {
                    // Ordinary feature continuation needs the accepted tip and
                    // history, not every historical pattern tool/Body handle.
                    // A later Pattern request explicitly rejects this compact
                    // checkpoint and rebuilds its complete required context.
                    stage->tools.clear();stage->bodies.clear();stage->bases.clear();
                    stage->pattern_context_complete=false;
                    stage->bytes=stage->compact_bytes;
                    if(predecessor!=impl_->stages.end() && stage->bytes+predecessor_bytes>impl_->stage_budget && predecessor->second->pattern_context_complete) {
                        auto compact=std::make_shared<Impl::Stage>(*predecessor->second);
                        compact->tools.clear();compact->bodies.clear();compact->bases.clear();
                        compact->pattern_context_complete=false;compact->bytes=compact->compact_bytes;
                        if(stage->bytes+Impl::private_stage_bytes(*compact)<=impl_->stage_budget) {
                            const auto predecessor_key=predecessor->first;
                            impl_->erase_stage(predecessor);
                            impl_->stage_bytes+=impl_->additional_stage_bytes(*compact);
                            impl_->history_budget.retain(compact->history);
                            impl_->stages.emplace(predecessor_key,std::move(compact));
                        }
                    }
                }
                stage->used=++impl_->clock;
                impl_->accounting_ms+=std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-accounting_begin).count();
                check_admission();
                if(stage->bytes<=impl_->stage_budget) {
                    const auto key=runtime.stage_keys[spec_index];
                    const auto old=impl_->stages.find(key);
                    if(old!=impl_->stages.end())impl_->erase_stage(old);
                    impl_->trim_stages(stage.get());
                    impl_->stage_bytes+=impl_->additional_stage_bytes(*stage);
                    impl_->history_budget.retain(stage->history);
                    impl_->stages.emplace(key,std::move(stage));
                }
            }
        } catch (const Standard_Failure& error) {
            throw std::invalid_argument("FEATURE_FAILED[" + spec.feature_id +
                                        "]: " + error.GetMessageString());
        } catch (const std::invalid_argument& error) {
            throw std::invalid_argument("FEATURE_FAILED[" + spec.feature_id + "]: " + error.what());
        } catch (const std::exception& error) {
            throw std::runtime_error("FEATURE_FAILED[" + spec.feature_id + "]: " + error.what());
        }
    }
    if (result.IsNull())
        throw std::invalid_argument("feature chain contains no solid geometry");
    if (!result_validated) validate_body_solid_set(result,&facts);
    evaluation.geometry_id = result_id.empty() ? impl_->store(result) : result_id;
    impl_->shapes.at(evaluation.geometry_id).validated=true;
    stats.stage_cache_bytes=impl_->stage_bytes;stats.stage_evictions=impl_->stage_evictions-evictions_before;
    stats.cache_accounting_ms=impl_->accounting_ms-accounting_started;
    stats.cache_accounting_serializations=impl_->accounting_serializations-accounting_serializations_started;
    stats.volume_integrations=detail::volume_integration_calls()-integrations_before;
    return evaluation;
}

GeometryId OcctKernel::evaluateProfilePads(const std::vector<ProfilePadSpec>& specs,
                                           const std::vector<uint8_t>& base_brep) {
    return evaluateProfilePadsWithHistory(specs, base_brep).geometry_id;
}

ProfileEvaluationResult OcctKernel::evaluateGeometryFeature(const GeometryFeatureSpec& spec,
    const PartRuntimeOptions& runtime) {
    const auto began=std::chrono::steady_clock::now();
    auto built=detail::build_geometry_feature(spec,runtime.cancelled);
    if(spec.operation=="SECTION_SOLID" || spec.operation=="CYLINDRICAL_WRAP" || spec.operation=="THICKEN"||spec.operation=="CLOSE_SURFACE"||spec.operation=="MOVE_PLANAR_FACE"||spec.operation == "RESIZE_BORE" || spec.operation == "RESIZE_SHAFT" || spec.operation == "TRANSLATE_FACE" || spec.operation == "ROTATE_FACE")throw std::invalid_argument("THICKEN_REQUIRES_BODY_FEATURE_PIPELINE");
    ProfileEvaluationResult result;
    result.geometry_id=impl_->store(built.shape);
    FeatureResult f;f.feature_id=spec.feature_id;f.result_id=spec.result_id;
    f.result_geometry_id=result.geometry_id;f.topology_history_complete=true;
    auto& h=f.topology_history;h.feature_id=spec.feature_id;h.result_geometry_id=result.geometry_id;h.policy_digest=topology_policy_digest();
    const auto naming_started=std::chrono::steady_clock::now();
    std::map<TopAbs_ShapeEnum,TopTools_IndexedMapOfShape> maps;
    for(auto type:{TopAbs_FACE,TopAbs_EDGE,TopAbs_VERTEX})TopExp::MapShapes(built.shape,type,maps[type]);
    std::vector<NamedShape> names;for(const auto& n:built.named)names.push_back({n.ref,n.shape});
    const auto adjacency=indexed_adjacency(names);
    for(size_t i=0;i<built.named.size();++i){
        const auto& n=built.named[i];const auto type=persistent_topology_type(n.shape);const auto local=maps[n.shape.ShapeType()].FindIndex(n.shape);
        if(local==0)throw std::runtime_error("GEOMETRY_NAMING_INVALID_LOCATOR");
        // Naming identity uses IsSame; evidence must use the final face occurrence
        // after sewing/orientation, just as the material-history pipeline does.
        const auto occurrence=n.shape.ShapeType()==TopAbs_FACE?maps[TopAbs_FACE](local):n.shape;
        auto evidence=topology_evidence(occurrence);append_semantic_role(evidence,n.ref,type);
        for(const auto neighbor:adjacency[i])evidence.adjacent.push_back(names[neighbor].ref);
        sort_refs(evidence.adjacent);
        f.semantic_outputs.push_back({n.ref,type,static_cast<uint64_t>(local),evidence});
        h.lineage.push_back({n.sources,n.ref,n.evolution,evidence});
    }
    size_t total=0;for(const auto& m:maps)total+=static_cast<size_t>(m.second.Extent());
    if(total!=f.semantic_outputs.size())throw std::runtime_error("GEOMETRY_NAMING_INCOMPLETE");
    h.evidence_digest=topology_history_digest(h);result.feature_results.push_back(std::move(f));
    if(runtime.stats){auto& stats=*runtime.stats;stats={};stats.stages_executed=1;stats.generator_calls=1;stats.executed_feature_ids.push_back(spec.feature_id);stats.exact_ms=std::chrono::duration<double,std::milli>(naming_started-began).count();stats.naming_ms=std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-naming_started).count();}
    return result;
}

BoundingBox OcctKernel::getBoundingBox(const GeometryId& id) {
    Bnd_Box box;
    BRepBndLib::Add(impl_->find(id), box);
    return to_bbox(box);
}

const TopoDS_Shape& OcctKernel::analysis_shape(const GeometryId& id) const {
    return impl_->find(id);
}

GeometryId OcctKernel::store_exchange_shape(const TopoDS_Shape& shape) {
    return impl_->store(shape);
}

std::vector<uint64_t> OcctKernel::expandEdges(const GeometryId& id, const std::string& kind,
                                               uint64_t local_id, const std::string& scope) {
    const auto& stock = impl_->find(id);
    TopTools_IndexedMapOfShape faces, edges;
    TopExp::MapShapes(stock, TopAbs_EDGE, edges);
    if (kind=="FACE") TopExp::MapShapes(stock, TopAbs_FACE, faces);
    const auto& seeds = kind=="FACE" ? faces : edges;
    if ((kind!="FACE" && kind!="EDGE") || !local_id || local_id>static_cast<uint64_t>(seeds.Extent()))
        throw std::invalid_argument("EDGE_SCOPE_INVALID_SEED");
    std::vector<uint64_t> ids;
    for (const auto& edge : expand_dressup_edges(stock,seeds(static_cast<int>(local_id)),scope))
        ids.push_back(edges.FindIndex(edge));
    return ids;
}

std::vector<DrawingCurve> OcctKernel::project_drawing(
    const std::vector<std::pair<std::string, GeometryId>>& bodies,
    const std::string& direction, const std::function<bool()>& cancelled) {
    std::vector<std::pair<std::string, TopoDS_Shape>> shapes;
    for (const auto& [body, id] : bodies)
        shapes.emplace_back(body, impl_->find(id));
    return detail::orthographic_projection(shapes, direction, cancelled);
}

TopologyInfo OcctKernel::getTopologySummary(const GeometryId& id) {
    const auto& shape=impl_->find(id);TopologyInfo out;
    const auto count=[&](TopAbs_ShapeEnum type){TopTools_IndexedMapOfShape map;TopExp::MapShapes(shape,type,map);return static_cast<uint32_t>(map.Extent());};
    out.face_count=count(TopAbs_FACE);out.edge_count=count(TopAbs_EDGE);
    out.vertex_count=count(TopAbs_VERTEX);out.solid_count=count(TopAbs_SOLID);
    out.geometry_domain=out.solid_count?"SOLID_SET":out.face_count?"SHEET_SET":out.edge_count?"WIRE_SET":"POINT_SET";
    if((out.solid_count&&TopExp_Explorer(shape,TopAbs_FACE,TopAbs_SOLID).More())||
       (out.face_count&&TopExp_Explorer(shape,TopAbs_EDGE,TopAbs_FACE).More())||
       (out.edge_count&&TopExp_Explorer(shape,TopAbs_VERTEX,TopAbs_EDGE).More()))out.geometry_domain="MIXED_SET";
    return out;
}
const TopologyInfo& OcctKernel::getTopology(const GeometryId& id) {
    return getTopologyProperties(id, "", 0);
}

const TopologyInfo& OcctKernel::getTopologyProperties(const GeometryId& id, const std::string& kind,
                                                    uint64_t local_id, bool* cache_hit) {
    if (cache_hit) *cache_hit = false;
    if (!kind.empty() && kind != "FACE" && kind != "EDGE" && kind != "VERTEX")
        throw std::invalid_argument("TOPOLOGY_TYPE_INVALID");
    const auto cached = impl_->topologies.find(id);
    if (cached != impl_->topologies.end()) {
        const auto& full=cached->second;
        const auto available=kind=="FACE"?full.face_count:kind=="EDGE"?full.edge_count:kind=="VERTEX"?full.vertex_count:
            std::max({full.face_count,full.edge_count,full.vertex_count});
        if(local_id>available)throw std::invalid_argument("TOPOLOGY_LOCAL_ID_INVALID");
        if (cache_hit) *cache_hit = true;
        if(kind.empty()&&!local_id)return cached->second;
        const auto query=kind+"/"+std::to_string(local_id);
        auto& projections=impl_->topology_queries[id];const auto known=projections.find(query);
        if(known!=projections.end())return known->second;
        TopologyInfo selected{};selected.face_count=full.face_count;selected.edge_count=full.edge_count;
        selected.vertex_count=full.vertex_count;selected.solid_count=full.solid_count;selected.geometry_domain=full.geometry_domain;
        if(kind.empty()||kind=="FACE")for(const auto& face:full.faces)if(!local_id||face.local_id==local_id)selected.faces.push_back(face);
        if(kind.empty()||kind=="EDGE")for(const auto& edge:full.edges)if(!local_id||edge.local_id==local_id)selected.edges.push_back(edge);
        if(kind.empty()||kind=="VERTEX")for(const auto& vertex:full.vertices)if(!local_id||vertex.local_id==local_id)selected.vertices.push_back(vertex);
        if (local_id && !selected.faces.empty() && full.solid_count && full.face_count <= 4096) {
            const auto& shape = impl_->find(id);
            TopTools_IndexedMapOfShape faces, solids;
            TopExp::MapShapes(shape, TopAbs_FACE, faces);
            TopExp::MapShapes(shape, TopAbs_SOLID, solids);
            append_recognition(TopoDS::Face(faces(static_cast<int>(local_id))), faces, solids,
                               selected.faces.front());
        }
        return projections.emplace(query,std::move(selected)).first->second;
    }
    const auto query = kind + "/" + std::to_string(local_id);
    const auto queries = impl_->topology_queries.find(id);
    if (queries != impl_->topology_queries.end()) {
        const auto found = queries->second.find(query);
        if (found != queries->second.end()) { if (cache_hit) *cache_hit = true; return found->second; }
    }
    const TopoDS_Shape& shape = impl_->find(id);
    TopTools_IndexedMapOfShape face_map;
    TopTools_IndexedMapOfShape edge_map;
    TopTools_IndexedMapOfShape vertex_map;
    TopTools_IndexedMapOfShape solid_map;
    TopExp::MapShapes(shape, TopAbs_FACE, face_map);
    TopExp::MapShapes(shape, TopAbs_EDGE, edge_map);
    TopExp::MapShapes(shape, TopAbs_VERTEX, vertex_map);
    TopExp::MapShapes(shape, TopAbs_SOLID, solid_map);
    const auto available = kind=="FACE"?face_map.Extent():kind=="EDGE"?edge_map.Extent():kind=="VERTEX"?vertex_map.Extent():
        std::max({face_map.Extent(),edge_map.Extent(),vertex_map.Extent()});
    if (local_id > static_cast<uint64_t>(available)) throw std::invalid_argument("TOPOLOGY_LOCAL_ID_INVALID");

    TopologyInfo info{};
    info.face_count = static_cast<uint32_t>(face_map.Extent());
    info.edge_count = static_cast<uint32_t>(edge_map.Extent());
    info.vertex_count = static_cast<uint32_t>(vertex_map.Extent());
    info.solid_count = static_cast<uint32_t>(solid_map.Extent());
    info.geometry_domain = getTopologySummary(id).geometry_domain;

    for (int index = 1; index <= face_map.Extent(); ++index) {
        if ((!kind.empty() && kind != "FACE") || (local_id && local_id != static_cast<uint64_t>(index))) continue;
        const TopoDS_Face& face = TopoDS::Face(face_map(index));
        Bnd_Box box;
        BRepBndLib::Add(face, box);
        FaceInfo face_info{};
        face_info.local_id = static_cast<uint64_t>(index);
        face_info.surface_type = classify_surface(face);
        face_info.bbox = to_bbox(box);
        append_surface_properties(face, face_info);
        if(local_id) append_recognition(face,face_map,solid_map,face_info);
        info.faces.push_back(std::move(face_info));
    }
    for (int index = 1; index <= edge_map.Extent(); ++index) {
        if ((!kind.empty() && kind != "EDGE") || (local_id && local_id != static_cast<uint64_t>(index))) continue;
        const TopoDS_Edge& edge = TopoDS::Edge(edge_map(index));
        Bnd_Box box;
        BRepBndLib::Add(edge, box);
        EdgeInfo edge_info{};
        edge_info.local_id = static_cast<uint64_t>(index);
        edge_info.curve_type = classify_curve(edge);
        edge_info.bbox = to_bbox(box);
        append_curve_properties(edge, edge_info);
        // Display polylines belong exclusively to the visual snapshot.
        info.edges.push_back(std::move(edge_info));
    }
    for (int index = 1; index <= vertex_map.Extent(); ++index) {
        if ((!kind.empty() && kind != "VERTEX") || (local_id && local_id != static_cast<uint64_t>(index))) continue;
        const TopoDS_Vertex& vertex = TopoDS::Vertex(vertex_map(index));
        VertexInfo vertex_info{};
        vertex_info.local_id = static_cast<uint64_t>(index);
        vertex_info.point = to_vec3(BRep_Tool::Pnt(vertex));
        vertex_info.properties.push_back(
            number_property("tolerance", BRep_Tool::Tolerance(vertex)));
        info.vertices.push_back(std::move(vertex_info));
    }
    if (kind.empty() && !local_id) return impl_->topologies.emplace(id, std::move(info)).first->second;
    return impl_->topology_queries[id].emplace(query, std::move(info)).first->second;
}

void OcctKernel::validateResult(const GeometryId& id) {
    auto& stored=impl_->shapes.at(id);
    if(stored.validated)return;
    // This boundary also publishes imported mixed/open geometry. Body-only
    // membership gates belong to the Feature evaluator, which marks its result
    // validated there; a valid imported shell is not a failed solid operation.
    if(stored.shape.IsNull()||!BRepCheck_Analyzer(stored.shape).IsValid())
        throw std::runtime_error("INVALID_RESULT: invalid geometry result");
    for(TopExp_Explorer solids(stored.shape,TopAbs_SOLID);solids.More();solids.Next())
        if(!has_material(solids.Current()))throw std::runtime_error("INVALID_RESULT: empty solid");
    stored.validated=true;
}

double OcctKernel::getVolume(const GeometryId& id) {
    GProp_GProps properties;
    detail::volume_properties(impl_->find(id), properties);
    return properties.Mass();
}

namespace {
std::string mesh_seed_header(const GeometryId& geometry, double linear, double angular) {
    std::ostringstream header;
    header.imbue(std::locale::classic());
    header << "OCCCCAD mesh seed 1 " << OCC_VERSION_COMPLETE "+" OCCCCAD_OCCT_RECIPE_REVISION << ' ' << geometry << ' '
           << std::setprecision(std::numeric_limits<double>::max_digits10) << linear << ' ' << angular << '\n';
    return header.str();
}

using MeshShapeMap = std::array<TopTools_IndexedMapOfShape, 3>;
MeshShapeMap mesh_shape_map(const TopoDS_Shape& source) {
    MeshShapeMap shapes;
    TopExp::MapShapes(source, TopAbs_FACE, shapes[0]);
    TopExp::MapShapes(source, TopAbs_EDGE, shapes[1]);
    TopExp::MapShapes(source, TopAbs_VERTEX, shapes[2]);
    return shapes;
}

std::shared_ptr<const std::vector<uint8_t>> capture_mesh_packet(const GeometryId& geometry, double linear, double angular,
        const TopoDS_Shape& source, BRepBuilderAPI_Copy& copy) {
    const auto original = mesh_shape_map(source), packed = mesh_shape_map(copy.Shape());
    for (std::size_t type = 0; type < original.size(); ++type) {
        if (original[type].Extent() != packed[type].Extent()) return {};
        for (int id = 1; id <= original[type].Extent(); ++id) {
            if (!copy.ModifiedShape(original[type](id)).IsSame(packed[type](id)) ||
                original[type](id).Orientation() != packed[type](id).Orientation()) return {};
        }
    }
    std::ostringstream out(std::ios::binary);
    out << mesh_seed_header(geometry, linear, angular);
    BinTools::Write(copy.Shape(), out);
    if (!out.good()) return {};
    const auto bytes = std::move(out).str();
    if (bytes.size() > 64 * 1024 * 1024) return {};
    return std::make_shared<const std::vector<uint8_t>>(bytes.begin(), bytes.end());
}
}  // namespace

bool OcctKernel::hasMeshSeed(const GeometryId& id, double linear, double angular) const {
    return impl_->mesh_reuse.has(id, linear, angular);
}

size_t OcctKernel::restoreMeshSeed(const GeometryId& id, double linear, double angular, const std::vector<uint8_t>& bytes) {
    const auto header = mesh_seed_header(id, linear, angular);
    if (bytes.size() <= header.size() || bytes.size() > 64 * 1024 * 1024 ||
        !std::equal(header.begin(), header.end(), bytes.begin())) return 0;
    try {
        const auto& source = impl_->find(id);
        std::istringstream input(std::string(bytes.begin() + static_cast<std::ptrdiff_t>(header.size()), bytes.end()), std::ios::binary);
        TopoDS_Shape packed;
        BinTools::Read(packed, input);
        if (packed.IsNull() || input.bad()) return 0;
        const auto original = mesh_shape_map(source), restored = mesh_shape_map(packed);
        for (std::size_t type = 0; type < original.size(); ++type) {
            if (original[type].Extent() != restored[type].Extent()) return 0;
            for (int i = 1; i <= original[type].Extent(); ++i) {
                const auto& a = original[type](i);
                const auto& b = restored[type](i);
                if (a.Orientation() != b.Orientation()) return 0;
                for (int row = 1; row <= 3; ++row)
                    for (int column = 1; column <= 4; ++column)
                        if (a.Location().Transformation().Value(row, column) != b.Location().Transformation().Value(row, column)) return 0;
            }
        }
        for (int i = 1; i <= original[0].Extent(); ++i) {
            for (TopExp_Explorer a(original[0](i), TopAbs_EDGE), b(restored[0](i), TopAbs_EDGE); a.More() || b.More(); a.Next(), b.Next()) {
                if (!a.More() || !b.More() || a.Current().Orientation() != b.Current().Orientation() ||
                    original[1].FindIndex(a.Current()) != restored[1].FindIndex(b.Current())) return 0;
            }
        }
        impl_->mesh_reuse.policy(linear, angular);
        return impl_->mesh_reuse.admit(id, original[0], original[1], [&](const TopoDS_Shape& shape) {
            const auto type = shape.ShapeType() == TopAbs_FACE ? 0 : 1;
            return restored[type](original[type].FindIndex(shape));
        });
    } catch (const Standard_Failure&) {
        return 0;
    }
}

TessellationResult OcctKernel::tessellate(const GeometryId& geometry_id, const double linear_deflection,
                                          const double angular_deflection, const bool parallel) {
    return tessellate(geometry_id,linear_deflection,angular_deflection,parallel,{});
}

TessellationResult OcctKernel::tessellate(const GeometryId& geometry_id, const double linear_deflection,
                                          const double angular_deflection, const bool parallel,
                                          std::function<bool()> cancelled, std::function<bool()> fresh_cancelled, bool capture_mesh_seed) {
    const auto check_cancel=[&](){if(cancelled&&cancelled())throw std::runtime_error("EVALUATION_CANCELLED");};
    const auto mesh_admission=impl_->mesh_reuse.on_failure();
    check_cancel();
    validate_positive(linear_deflection, "linear_deflection");
    validate_positive(angular_deflection, "angular_deflection");
    try {
        impl_->mesh_reuse.policy(linear_deflection,angular_deflection);
        bool attempted_reuse=false;
        const auto produce = [&](bool preserveBoundary, bool reuse, double refinement = 1.0) {
            const auto start = std::chrono::steady_clock::now();
            auto elapsed = [](auto from) { return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now()-from).count(); };
            // A TopoDS value copy aliases the same TShapes. Copy geometry as well, omit
            // old triangulations: meshing must never mutate resident exact geometry.
            const auto& source = impl_->find(geometry_id);
            BRepBuilderAPI_Copy copy(source, Standard_True, Standard_False);
            const auto shape = copy.Shape();
            TopTools_IndexedMapOfShape face_map, edge_map, vertex_map;
            TopExp::MapShapes(source, TopAbs_FACE, face_map);
            TopExp::MapShapes(source, TopAbs_EDGE, edge_map);
            const auto copy_done = std::chrono::steady_clock::now();
            std::vector<Handle(Poly_Triangulation)> seeded;
            if(reuse && !preserveBoundary)attempted_reuse=impl_->mesh_reuse.seed(geometry_id,face_map,edge_map,copy,seeded)>0;
            const auto seed_done = std::chrono::steady_clock::now();
            IMeshTools_Parameters parameters;
            parameters.Deflection = linear_deflection * refinement;
            parameters.Angle = angular_deflection * refinement;
            parameters.AngleInterior = angular_deflection * refinement;
            parameters.InParallel = !preserveBoundary && refinement == 1.0 && parallel;
            parameters.EnableControlSurfaceDeflectionAllSurfaces = Standard_True;
            BRepMesh_IncrementalMesh mesher;
            mesher.SetShape(shape); mesher.ChangeParameters()=parameters;
            const Handle(Message_ProgressIndicator) progress=new PartProgress(cancelled);
            mesher.Perform(display_mesh_context(preserveBoundary),progress->Start());
            check_cancel();
            constexpr int invalid_mesh = IMeshData_OpenWire | IMeshData_SelfIntersectingWire | IMeshData_Failure
                | IMeshData_UnorientedWire | IMeshData_TooFewPoints | IMeshData_UserBreak;
            if (!mesher.IsDone() || (mesher.GetStatusFlags() & invalid_mesh)) {
                throw std::runtime_error("VISUAL_MESH_FAILED:status="+std::to_string(mesher.GetStatusFlags()));
            }
            TessellationResult result;
            std::vector<Vec3> surface_normals;
            result.timings.meshing_ms = elapsed(start);
            result.bbox = getBoundingBox(geometry_id);
            result.timings.copy_ms = std::chrono::duration<double,std::milli>(copy_done-start).count();
            result.timings.seed_ms = std::chrono::duration<double,std::milli>(seed_done-copy_done).count();
            result.timings.native_ms = result.timings.meshing_ms - result.timings.copy_ms - result.timings.seed_ms;
            TopExp::MapShapes(source, TopAbs_VERTEX, vertex_map);
            std::vector<std::vector<detail::VisualEdgeUse>> boundaries(edge_map.Extent());
            const auto extraction = std::chrono::steady_clock::now();
            for (int face_id = 1; face_id <= face_map.Extent(); ++face_id) {
                check_cancel();
                const auto face = TopoDS::Face(copy.ModifiedShape(face_map(face_id)).Oriented(face_map(face_id).Orientation()));
                TopLoc_Location location;
                const auto triangulation = BRep_Tool::Triangulation(face, location);
                if (triangulation.IsNull() || triangulation->NbTriangles() == 0)
                    throw std::runtime_error("VISUAL_MISSING_FACE:" + std::to_string(face_id));
                if (!seeded.empty()) {
                    if (seeded[face_id] == triangulation) ++result.timings.reused_faces;
                    else seeded[face_id].Nullify();
                }
                const uint32_t base = static_cast<uint32_t>(result.vertices.size());
                for (int n = 1; n <= triangulation->NbNodes(); ++n)
                    result.vertices.push_back(to_vec3(triangulation->Node(n).Transformed(location.Transformation())));
                for (int t = 1; t <= triangulation->NbTriangles(); ++t) {
                    int a, b, c;
                    triangulation->Triangle(t).Get(a,b,c);
                    if (face.Orientation() == TopAbs_REVERSED) std::swap(b,c);
                    result.triangles.push_back({base+uint32_t(a-1),base+uint32_t(b-1),base+uint32_t(c-1)});
                    result.face_ids.push_back(face_id);
                }
                const auto surface_normal_start=std::chrono::steady_clock::now();
                detail::append_surface_normals(face,triangulation,surface_normals,result.timings,check_cancel);
                result.timings.normals_ms+=elapsed(surface_normal_start);
                const auto edge_start = std::chrono::steady_clock::now();
                // Traverse every oriented EdgeUse, including both sides of a periodic
                // seam. Looking up only one polygon per topological edge loses seams.
                for (TopExp_Explorer uses(face_map(face_id).Oriented(TopAbs_FORWARD), TopAbs_EDGE); uses.More(); uses.Next()) {
                    const auto original = TopoDS::Edge(uses.Current());
                    const auto edge = TopoDS::Edge(copy.ModifiedShape(original).Oriented(original.Orientation()));
                    const auto polygon = BRep_Tool::PolygonOnTriangulation(edge, triangulation, location);
                    const auto edge_id = edge_map.FindIndex(original);
                    if (polygon.IsNull() || polygon->NbNodes() < 2)
                        throw std::runtime_error("VISUAL_MISSING_BOUNDARY:face="+std::to_string(face_id)+":edge="+std::to_string(edge_id));
                    for (int i = 1; i <= polygon->NbNodes(); ++i) {
                        const auto node = polygon->Node(i);
                        if (node < 1 || node > triangulation->NbNodes()) throw std::runtime_error("VISUAL_BOUNDARY_INDEX");
                    }
                    boundaries[edge_id-1].push_back(detail::visual_edge_use(face_id,face,edge,triangulation,polygon,result.vertices,base));
                }
                result.timings.edges_ms += elapsed(edge_start);
            }
            result.timings.faces_ms = elapsed(extraction) - result.timings.edges_ms-result.timings.normals_ms;
            const auto edge_validation = std::chrono::steady_clock::now();
            detail::MeshReuse::EdgeProfiles profiles;
            std::vector<std::shared_ptr<BRepAdaptor_Surface>> surfaces(face_map.Extent());
            auto distance = [](const Vec3& a, const Vec3& b) { return std::hypot(a.x-b.x, a.y-b.y, a.z-b.z); };
            for (int id = 1; id <= edge_map.Extent(); ++id) {
                const auto edge = TopoDS::Edge(edge_map(id));
                auto& uses = boundaries[id-1];
                if (uses.empty()) {
                    // Free curves use the very same mesher and deflection policy as
                    // face boundaries. A second sampler produces visibly different
                    // chords when a source curve overlaps its extruded surface.
                    if (BRep_Tool::Degenerated(edge)) continue;
                    BRepAdaptor_Curve curve(edge);
                    if (!std::isfinite(curve.FirstParameter()) || !std::isfinite(curve.LastParameter()))
                        throw std::runtime_error("VISUAL_UNBOUNDED_CURVE");
                    TopLoc_Location location;
                    const auto meshed = TopoDS::Edge(copy.ModifiedShape(edge));
                    const auto polygon = BRep_Tool::Polygon3D(meshed, location);
                    if (polygon.IsNull() || polygon->NbNodes() < 2)
                        throw std::runtime_error("VISUAL_MISSING_CURVE:" + std::to_string(id));
                    EdgePolyline line{static_cast<uint64_t>(id), {}};
                    for (int i = 1; i <= polygon->NbNodes(); ++i)
                        line.points.push_back(to_vec3(polygon->Nodes()(i).Transformed(location.Transformation())));
                    detail::append_edge_profile(result,id,edge,line.points,uses,check_cancel);
                    ++result.timings.computed_edge_profiles;
                    result.edges.push_back(std::move(line));
                    continue;
                }
                const auto& canonical = uses.front().points;
                // Compare every neighbor using the exact model's own uncertainty, not
                // display deflection. No coordinate welding or independent resampling.
                double tolerance = std::max(Precision::Confusion(), BRep_Tool::Tolerance(edge));
                for (TopExp_Explorer v(edge, TopAbs_VERTEX); v.More(); v.Next())
                    tolerance = std::max(tolerance, BRep_Tool::Tolerance(TopoDS::Vertex(v.Current())));
                for (auto& use : uses) {
                    bool forward = use.points.size() == canonical.size(), reverse = forward;
                    for (size_t i = 0; i < use.points.size() && (forward || reverse); ++i) {
                        forward = forward && distance(use.points[i],canonical[i]) <= tolerance;
                        reverse = reverse && distance(use.points[i],canonical[canonical.size()-1-i]) <= tolerance;
                    }
                    if (!forward && !reverse) throw std::runtime_error("VISUAL_ADJACENT_BOUNDARY_MISMATCH:edge="+std::to_string(id));
                    use.reversed=!forward;
                }
                if (BRep_Tool::Degenerated(edge)) {
                    for (const auto& p : canonical) if (distance(p,canonical.front()) > tolerance)
                        throw std::runtime_error("VISUAL_INVALID_DEGENERATE_EDGE");
                    continue; // poles have topology vertices, no drawable line
                }
                result.edges.push_back({static_cast<uint64_t>(id), canonical});
                const auto profile_start=std::chrono::steady_clock::now();
                check_cancel();
                if (reuse && !preserveBoundary && impl_->mesh_reuse.append_profile(geometry_id,id,canonical,uses,result,profiles)) {
                    ++result.timings.reused_edge_profiles;
                } else {
                    const auto first = result.edge_profile.size();
                    detail::prepare_edge_profile(uses,surfaces);
                    detail::append_edge_profile(result,id,edge,canonical,uses,check_cancel);
                    ++result.timings.computed_edge_profiles;
                    if (!preserveBoundary)
                        impl_->mesh_reuse.remember_profile(id,canonical,uses,result,first,profiles);
                }
                result.timings.edge_profile_ms+=elapsed(profile_start);
            }
            for (int id = 1; id <= vertex_map.Extent(); ++id)
                result.topology_vertices.push_back({static_cast<uint64_t>(id), to_vec3(BRep_Tool::Pnt(TopoDS::Vertex(vertex_map(id))))});
            result.timings.edges_ms += elapsed(edge_validation);
            const auto normals = std::chrono::steady_clock::now();
            if(result.timings.surface_normal_fallbacks){
                compute_mesh_normals(result);
                for(size_t i=0;i<surface_normals.size();++i){const auto& n=surface_normals[i];
                    if(n.x*n.x+n.y*n.y+n.z*n.z>.5)result.normals[i]=n;}
            }else result.normals=std::move(surface_normals);
            result.timings.normals_ms += elapsed(normals);
            result.timings.computed_faces=face_map.Extent()-result.timings.reused_faces;
            const auto& admission=fresh_cancelled?fresh_cancelled:cancelled;
            if(admission&&admission())throw std::runtime_error("EVALUATION_CANCELLED");
            if (!preserveBoundary && refinement == 1.0) {
                impl_->mesh_reuse.admit(geometry_id, face_map, edge_map, [&](const auto& original) { return copy.ModifiedShape(original); }, std::move(profiles), seeded);
                if (capture_mesh_seed && result.triangles.size() >= 50'000)
                    result.mesh_seed = capture_mesh_packet(geometry_id, linear_deflection, angular_deflection, source, copy);
            }
            return result;
        };
        const auto checked_mesh = [&](bool reuse, double refinement) {
            try {
                try { return produce(false, reuse, refinement); }
                catch (const std::runtime_error& error) {
                    if (!reuse || !attempted_reuse || std::string(error.what()).rfind("VISUAL_", 0) != 0) throw;
                    impl_->mesh_reuse.clear();
                    return produce(false, false, refinement);
                }
            } catch (const std::runtime_error& error) {
                const std::string cause = error.what();
                if (cause.rfind("VISUAL_ADJACENT_BOUNDARY_MISMATCH:", 0) != 0 &&
                    cause != "VISUAL_MESH_FAILED:status=" + std::to_string(IMeshData_UnorientedWire)) throw;
                std::clog << "mesh stage=boundary_preserving_retry refinement=" << refinement << " cause=" << cause << '\n';
                return produce(true, false, refinement);
            }
        };
        // Narrow trimmed faces can collapse between samples. Each bounded
        // retry uses a fresh copy and the same face and edge coverage checks.
        for (double refinement = 1.0; ; refinement *= 0.5) {
            check_cancel();
            try { return checked_mesh(refinement == 1.0, refinement); }
            catch (const std::runtime_error& error) {
                const std::string cause = error.what();
                if (refinement == 0.25 || (cause.rfind("VISUAL_MISSING_FACE:", 0) != 0 &&
                    cause != "VISUAL_MESH_FAILED:status=" + std::to_string(IMeshData_Failure))) throw;
                std::clog << "mesh stage=refinement_retry factor=" << refinement * 0.5 << " cause=" << cause << '\n';
            }
        }
    } catch (const Standard_Failure& error) {
        throw std::runtime_error(std::string("VISUAL_OCCT_FAILURE:") + (error.GetMessageString() ? error.GetMessageString() : "unknown"));
    }
}

GeometryId OcctKernel::chamfer(const GeometryId& id,
                               const std::vector<uint64_t>& /*edge_local_ids*/,
                               const double distance) {
    validate_positive(distance, "distance");
    return impl_->store(impl_->find(id));
}

GeometryId OcctKernel::fillet(const GeometryId& id, const std::vector<uint64_t>& /*edge_local_ids*/,
                              const double radius) {
    validate_positive(radius, "radius");
    return impl_->store(impl_->find(id));
}

std::shared_ptr<const std::vector<uint8_t>> OcctKernel::borrowBrepr(const GeometryId& id) const {
    return impl_->shapes.at(id).brep;
}

std::vector<uint8_t> OcctKernel::serializeBrepr(const GeometryId& id) {
    const auto iterator = impl_->shapes.find(id);
    if (iterator == impl_->shapes.end()) {
        throw std::out_of_range("geometry is not resident: " + id);
    }
    return *iterator->second.brep;
}

std::vector<uint8_t> OcctKernel::serializeStep(const GeometryId& id) {
    ExchangeGraph graph;
    graph.definitions.push_back({"part","Part","PART",id,{}});
    graph.roots.push_back({"root","part","Part",{}});
    return writeStepGraph(graph);
}

}  // namespace occccad::kernel
