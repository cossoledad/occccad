#pragma once
#include <BRepTools_History.hxx>
#include <Geom2d_Curve.hxx>
#include <Geom_Surface.hxx>
#include <TopoDS_Edge.hxx>
#include <TopoDS_Face.hxx>

#include <internal/surface_contact.hpp>

#include <functional>
#include <optional>
#include <vector>

namespace occccad::kernel::detail {
struct FillEdgeDeviation {
    double distance;
    gp_Pnt point;
};
std::optional<FillEdgeDeviation> measure_curve_on_face(const TopoDS_Edge& source,
                                                       const TopoDS_Edge& result,
                                                       const TopoDS_Face& face);

enum class FillSupport { plane, ruled, four_sided };
struct FillBoundaryFace {
    TopoDS_Face face;
    BRepTools_History history;
};
// Parameter curves use the original 3D curve's parameter, independently of wire sense.
// A null curve requests OCCT's native planar projection.
struct FillTrim {
    TopoDS_Edge source;
    Handle(Geom2d_Curve) pcurve;
};
bool trim_fill_support(const Handle(Geom_Surface) & surface, const std::vector<FillTrim>& trims,
                       double tolerance, const std::function<void()>& check, FillBoundaryFace& out);
bool trim_contact_surface(const std::vector<TopoDS_Edge>& loop, const SurfaceContact& support,
                          double target, const std::function<void()>& check, FillBoundaryFace& out);
struct FillSearchStats {
    int directSupports = 0, graphFits = 0, plateBuilds = 0;
};
bool build_projected_fill(const std::vector<TopoDS_Edge>& loop, double tolerance,
                          const std::function<void()>& check, FillBoundaryFace& out,
                          FillSearchStats* stats = nullptr,
                          const std::vector<SurfaceContact>& contacts = {}, double acceptance = 0);
FillBoundaryFace solve_fill_loop(const std::vector<TopoDS_Edge>& loop, double target,
                                 double acceptance, bool managed,
                                 const std::function<void()>& check,
                                 FillSearchStats* stats = nullptr,
                                 const std::vector<SurfaceContact>& contacts = {});
// One trimmed face with the original finite 3D curves, verified against its support.
bool build_fill_boundary_face(const std::vector<TopoDS_Edge>& loop, double tolerance,
                              FillSupport support, const std::function<void()>& check,
                              FillBoundaryFace& out);
}  // namespace occccad::kernel::detail
