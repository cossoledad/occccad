// Internal OCCT Kernel Adapter — implementation class
//
// This header is NOT part of the public API.
// It is only used within kernel/occt and workers/geometry.

#ifndef INTERNAL_OCCT_KERNEL_HPP
#define INTERNAL_OCCT_KERNEL_HPP

#include <occccad/kernel/kernel.hpp>
#include <occccad/kernel/drawing.hpp>
#include <occccad/kernel/dmu.hpp>
#include <occccad/kernel/measurement.hpp>
#include <occccad/kernel/topology_naming.hpp>
#include <occccad/kernel/geometry_feature.hpp>

#include <memory>
#include <optional>
#include <functional>
#include <string>
#include <unordered_map>
#include <vector>

// Forward declarations (OCCT types isolated to .cpp)
class TopoDS_Shape;

namespace occccad::kernel {

struct PartStageExecution {std::string feature_id,input_digest,geometry_id;bool reused=false;};
struct PartRuntimeStats {
    size_t stages_executed = 0, stages_reused = 0, generator_calls = 0,
           modifier_calls = 0, body_operation_calls = 0, stage_cache_bytes = 0, stage_evictions = 0;
    double exact_ms = 0, naming_ms = 0;
    double generator_prepare_ms = 0, body_operation_ms = 0, boolean_build_ms = 0, material_witness_ms = 0;
    double same_domain_ms = 0, solid_validation_ms = 0, brep_snapshot_ms = 0, correspondence_ms = 0;
    double brep_check_ms = 0, solid_material_ms = 0;
    uint32_t parallel_brep_checks = 0;
    double base_ms = 0, adjacency_ms = 0;
    double cache_accounting_ms = 0;
    size_t cache_accounting_serializations = 0;
    size_t volume_integrations = 0, face_evidence_computed = 0, face_evidence_reused = 0;
    bool base_stage_restored = false;
    std::vector<std::string> executed_feature_ids, reused_feature_ids;
    std::vector<PartStageExecution> stages;
};
struct PartBaseStage {
    GeometryId geometry_id;
    bool validated = false;
    FeatureResult root;
};
struct PartRuntimeOptions {
    // Keys are canonical frozen prefix digests, including naming context/policy.
    std::vector<std::string> stage_keys;
    bool force_cold = false;
    std::function<bool()> cancelled;
    // Unthrottled cancellation at immutable checkpoint admission boundaries.
    std::function<bool()> fresh_cancelled;
    PartRuntimeStats* stats = nullptr;
    std::optional<PartBaseStage> base_stage;
    FrozenFeatureResult::handle_type continuation;
};

/// OCCT-backed implementation of ICadKernel.
///
/// Manages a set of loaded geometries, each keyed by GeometryId.
/// All OCCT types are confined to the implementation file.
class OcctKernel : public ICadKernel {
public:
    // Exchange RPCs own a short-lived graph: keep every definition until the
    // operation completes instead of evicting handles still in that graph.
    explicit OcctKernel(bool retain_operation_graph = false);
    ~OcctKernel() override;

    // Non-copyable, movable
    OcctKernel(const OcctKernel&) = delete;
    OcctKernel& operator=(const OcctKernel&) = delete;
    OcctKernel(OcctKernel&&) noexcept;
    OcctKernel& operator=(OcctKernel&&) noexcept;

    // ICadKernel
    GeometryId loadBrepr(const std::vector<uint8_t>& data) override;
    GeometryId loadStep(const std::string& path) override;
    std::vector<ExchangeBody> importElements(const ExchangeDefinition& definition);
    ExchangeGraph readStepGraph(const std::string& path);
    std::vector<uint8_t> writeStepGraph(const ExchangeGraph& graph);
    uint32_t inspectStepRootCount(const std::string& path) override;
    GeometryId loadStepRoot(const std::string& path, uint32_t root_index) override;
    // Preserve each located Solid occurrence; component ordinal is not a persistent topology ID.
    std::vector<GeometryId> splitSolids(const GeometryId& id) override;
    GeometryId repairImportedSolid(const GeometryId& id) override;
    GeometryId repairImportedGeometry(const GeometryId& id) override;
    GeometryId combine(const std::vector<PlacedGeometry>& components) override;
    void unload(const GeometryId& id) override;

    GeometryId createBox(double dx, double dy, double dz) override;
    GeometryId createRectangularPad(const RectangularPadSpec& spec) override;
    GeometryId evaluateRectangularPads(const std::vector<RectangularPadSpec>& specs,
                                       const std::vector<uint8_t>& base_brep = {}) override;
    GeometryId evaluateProfilePads(const std::vector<ProfilePadSpec>& specs,
                                   const std::vector<uint8_t>& base_brep = {}) override;
    ProfileEvaluationResult evaluateProfilePadsWithHistory(
        const std::vector<ProfilePadSpec>& specs, const std::vector<uint8_t>& base_brep = {},
        const ImportTopologySeed* import_seed = nullptr,
        const PartRuntimeOptions& runtime = {});
    ProfileEvaluationResult evaluateGeometryFeature(const GeometryFeatureSpec& spec,
        const PartRuntimeOptions& runtime = {});

    TopologyInfo getTopologySummary(const GeometryId& id);
    BoundingBox getBoundingBox(const GeometryId& id) override;
    const TopologyInfo& getTopology(const GeometryId& id) override;
    std::vector<uint64_t> expandEdges(const GeometryId& id, const std::string& kind,
                                      uint64_t local_id, const std::string& scope);
    const TopologyInfo& getTopologyProperties(const GeometryId& id, const std::string& kind,
                                             uint64_t local_id, bool* cache_hit = nullptr);
    void validateResult(const GeometryId& id);
    double getVolume(const GeometryId& id) override;

    TessellationResult tessellate(const GeometryId& id, double linear_deflection = visual_linear_deflection_mm,
                                  double angular_deflection = visual_angular_deflection_radians, bool parallel = true) override;
    TessellationResult tessellate(const GeometryId& id, double linear_deflection,
                                  double angular_deflection, bool parallel, std::function<bool()> cancelled, std::function<bool()> fresh_cancelled = {}, bool capture_mesh_seed = false);
    bool hasMeshSeed(const GeometryId& id, double linear, double angular) const;
    size_t restoreMeshSeed(const GeometryId& id, double linear, double angular, const std::vector<uint8_t>& bytes);

    GeometryId chamfer(const GeometryId& id, const std::vector<uint64_t>& edge_local_ids,
                       double distance) override;

    GeometryId fillet(const GeometryId& id, const std::vector<uint64_t>& edge_local_ids,
                      double radius) override;

    // Immutable byte ownership may outlive resident eviction or the kernel.
    std::shared_ptr<const std::vector<uint8_t>> borrowBrepr(const GeometryId& id) const;
    std::vector<uint8_t> serializeBrepr(const GeometryId& id) override;
    GeometryId loadStepData(const std::vector<uint8_t>& data) override;
    std::vector<uint8_t> serializeStep(const GeometryId& id) override;

    // Additional accessors
    std::vector<BooleanRegion> analyze_boolean_regions(const BodyToolInput& target, const BodyToolInput& tool,
        const std::function<bool()>& cancelled = {});
    void clear_runtime_cache();
    void set_runtime_cache_budget(size_t bytes);
    size_t runtime_cache_bytes() const noexcept;
    size_t resident_count() const noexcept;
    bool is_loaded(const GeometryId& id) const noexcept;
    InterferenceResult analyze_interference(const PlacedGeometry& first, const PlacedGeometry& second,
        double clearance, double tolerance, const std::function<bool()>& cancelled = {},
        bool threshold_only = false, bool details = false);

    SpatialGeometryResult analyze_spatial(const PlacedGeometry& source,const std::vector<PlacedGeometry>& targets,
        const SpatialGeometryOptions& options,const std::function<bool()>& cancelled={});
    std::vector<DrawingCurve> project_drawing(
        const std::vector<std::pair<std::string,GeometryId>>& bodies,
        const std::string& direction, const std::function<bool()>& cancelled);
    MeasurementResult measure_geometry(const std::string& kind,
        const std::vector<std::vector<MeasurementElement>>& operands,
        const std::function<bool()>& cancelled={}, uint32_t sample_count=256);
private:
    const TopoDS_Shape& analysis_shape(const GeometryId& id) const;
    GeometryId store_exchange_shape(const TopoDS_Shape& shape);
    struct InterferenceCache;
    std::shared_ptr<InterferenceCache> interference_cache_;
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

}  // namespace occccad::kernel

#endif  // INTERNAL_OCCT_KERNEL_HPP
