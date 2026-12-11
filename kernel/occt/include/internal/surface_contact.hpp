#pragma once
#include <Geom2d_Curve.hxx>
#include <TopoDS_Edge.hxx>
#include <TopoDS_Face.hxx>
#include <gp_Ax3.hxx>
#include <gp_Vec.hxx>

#include <array>
#include <functional>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace occccad::kernel {
struct GeometryFeatureSpec;
namespace detail {
struct GeometryFeatureBuild;
struct FillBoundaryFace;
// The support and pcurve are resolved against a frozen selection in source-curve parameter.
struct SurfaceContact {
    TopoDS_Edge edge;
    TopoDS_Face face;
    Handle(Geom2d_Curve) pcurve;
    int order;
    std::string id;
};
std::optional<std::array<double, 5>> fill_graph_derivatives(const SurfaceContact&, double parameter,
                                                            const gp_Ax3& chart, double width,
                                                            double height);
void inspect_surface_corners(const std::vector<TopoDS_Edge>& loop,
                             const std::vector<SurfaceContact>& contacts);
struct SurfaceContactMetrics {
    unsigned samples = 0;
    double maxAngle = 0, maxCurvature = 0, sumAngle = 0, sumCurvature = 0;
};
std::string inspect_surface_contacts(const FillBoundaryFace& candidate,
                                     const std::vector<SurfaceContact>& contacts,
                                     const std::function<void()>& check,
                                     SurfaceContactMetrics* metrics = nullptr);
// Normal component of the physical second derivative for a transverse tangent.
std::pair<gp_Vec, gp_Vec> bridge_contact_jet(const SurfaceContact&, double, const gp_Vec&);
// Measure the ordered rectangle sides or the two directed rails in source parameters.
std::string rectangular_contact_error(const TopoDS_Face&, const std::vector<TopoDS_Edge>&,
                                      const std::vector<SurfaceContact>&, double target,
                                      const std::function<void()>&);
std::vector<SurfaceContact> resolve_surface_contacts(const GeometryFeatureSpec&,
                                                     const std::vector<GeometryFeatureBuild>&,
                                                     const std::function<void()>&);
}  // namespace detail
}  // namespace occccad::kernel
