#ifndef OCCCCAD_GEOMETRY_FEATURE_HPP
#define OCCCCAD_GEOMETRY_FEATURE_HPP

#include <occccad/kernel/kernel.hpp>
#include <occccad/kernel/topology_naming.hpp>

namespace occccad::kernel {
struct GeometryPlane {
    Vec3 origin, normal, u_direction;
    std::string id;
};
struct GeometryFeatureInput {
    std::shared_ptr<const BodyToolInput> source;
    std::vector<FeatureTopologyRef> members;
    bool reversed{};
    std::optional<GeometryPlane> plane;
};
struct GeometryControlPoint {
    std::string id;
    Vec3 position;
    std::vector<FeatureTopologyRef> sources;
};
struct GeometryCurveDefinition {
    std::vector<GeometryControlPoint> points;
    Vec3 normal, x_direction;
    double radius{}, start_angle{}, end_angle{};
    uint32_t degree{3};
    std::vector<double> knots, weights;
    std::vector<uint32_t> multiplicities;
    bool closed{};
};
struct GeometryOperationDefinition {
    Vec3 direction, origin;
    double distance{}, angle{}, start{}, end{1}, tension{1};
    std::string side;
};
struct GeometrySketchWire {
    std::string sketch_id;
    std::vector<ProfileCurveSpec> curves;
    Vec3 origin, normal, u_direction;
};
struct GeometryCouplingPoint {
    std::string id;
    Vec3 position;
};
struct GeometrySectionControl {
    std::string id;
    uint32_t section_index{};  // locator within this immutable request, never persisted
    std::optional<Vec3> closing_point, station_point;
    std::vector<GeometryCouplingPoint> couplings;
    std::optional<GeometryFeatureInput> bore;
};
struct GeometryBoundaryControl {
    std::string id, continuity{"G0"};
    uint32_t boundary_index{};
    std::optional<GeometryFeatureInput> support;
    double tension{1};
};
struct GeometrySurfaceDefinition {
    bool ruled{}, has_keep_point{}, has_second_keep_point{};
    std::string frame_mode;
    double tolerance{};
    double repair_limit{}; // Worker-local distance limit computed from frozen inputs.
    Vec3 keep_point;
    Vec3 second_keep_point;
    std::optional<GeometryFeatureInput> spine, guide;
    std::vector<GeometrySectionControl> sections;
    std::vector<GeometryBoundaryControl> boundaries;
};
struct GeometryFeatureSpec {
    double construction_tolerance{1e-7};
    bool automatic_tolerance{};
    std::string feature_id, result_id{"result"}, operation;
    std::vector<GeometryFeatureInput> inputs;
    GeometryCurveDefinition curve;
    GeometryOperationDefinition parameters;
    GeometrySketchWire sketch_wire;
    GeometrySurfaceDefinition surface;
    std::optional<ImportTopologySeed> import_seed;
    std::vector<uint8_t> import_brep;
};
}  // namespace occccad::kernel
#endif
