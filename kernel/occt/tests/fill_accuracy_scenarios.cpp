#include <BRepAdaptor_Curve.hxx>
#include <BRepAlgoAPI_Check.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include <BRepClass_FaceClassifier.hxx>
#include <BRepFill_CurveConstraint.hxx>
#include <BRepOffsetAPI_MakeFilling.hxx>
#include <BRepPrimAPI_MakeCylinder.hxx>
#include <BRepTools.hxx>
#include <BRep_Builder.hxx>
#include <BRep_Tool.hxx>
#include <GeomLProp_SLProps.hxx>
#include <GeomPlate_BuildPlateSurface.hxx>
#include <GeomPlate_MakeApprox.hxx>
#include <GeomPlate_PlateG0Criterion.hxx>
#include <GeomPlate_Surface.hxx>
#include <Geom_BSplineSurface.hxx>
#include <TopExp.hxx>
#include <TopoDS.hxx>

#include <internal/fill_boundary_face.hpp>
#include <internal/geometry_feature_support.hpp>
#include <internal/occt_kernel.hpp>

#include <gtest/gtest.h>

#include <algorithm>
#include <chrono>
#include <filesystem>
#include <iostream>
#include <sstream>

namespace occccad::kernel {
namespace {
using namespace detail;
using Clock = std::chrono::steady_clock;
double elapsed(Clock::time_point start) {
    return std::chrono::duration<double, std::milli>(Clock::now() - start).count();
}

// Maximum sampled rate of change in principal curvature per mm, restricted
// to the trimmed interior. This is a quality observation, not a validity test.
double curvature_variation(const TopoDS_Face& face) {
    auto surface = BRep_Tool::Surface(face);
    double a, b, c, d, max_rate = 0;
    BRepTools::UVBounds(face, a, b, c, d);
    struct Curvature {
        gp_Pnt position;
        double lo, hi;
    };
    std::optional<Curvature> previous[17][17];
    for (int i = 0; i < 17; ++i)
        for (int j = 0; j < 17; ++j) {
            const gp_Pnt2d uv(a + (b - a) * (i + .5) / 17, c + (d - c) * (j + .5) / 17);
            if (BRepClass_FaceClassifier(face, uv, Precision::PConfusion()).State() != TopAbs_IN)
                continue;
            GeomLProp_SLProps props(surface, uv.X(), uv.Y(), 2, Precision::Confusion());
            if (!props.IsCurvatureDefined())
                continue;
            Curvature here{props.Value(), props.MinCurvature(), props.MaxCurvature()};
            for (const auto* other :
                 {i ? &previous[i - 1][j] : nullptr, j ? &previous[i][j - 1] : nullptr})
                if (other && *other) {
                    const auto& v = **other;
                    double spacing = here.position.Distance(v.position);
                    if (spacing > Precision::Confusion())
                        max_rate = std::max(
                            max_rate,
                            std::max(std::abs(here.lo - v.lo), std::abs(here.hi - v.hi)) / spacing);
                }
            previous[i][j] = here;
        }
    return max_rate;
}

void compare_boundary(const char* file, int first, FillSupport support) {
    OcctKernel kernel;
    auto bytes = kernel.serializeBrepr(
        kernel.loadStep((std::filesystem::path(OCCCCAD_MODEL_FIXTURE_DIR) / file).string()));
    std::istringstream stream(std::string(bytes.begin(), bytes.end()));
    TopoDS_Shape shape;
    BRep_Builder builder;
    BRepTools::Read(shape, stream, builder);
    TopTools_IndexedMapOfShape map;
    TopExp::MapShapes(shape, TopAbs_EDGE, map);
    ASSERT_EQ(map.Extent(), first + 3);
    std::vector<TopoDS_Edge> loop{TopoDS::Edge(map(first))}, pending;
    for (int i = first + 1; i <= map.Extent(); ++i)
        pending.push_back(TopoDS::Edge(map(i)));
    const auto end = [](const auto& e) { return BRep_Tool::Pnt(TopExp::LastVertex(e, true)); };
    const auto start = [](const auto& e) { return BRep_Tool::Pnt(TopExp::FirstVertex(e, true)); };
    double gap = 0;
    while (!pending.empty()) {
        auto pos = std::find_if(pending.begin(), pending.end(), [&](auto e) {
            return std::min(end(loop.back()).Distance(start(e)),
                            end(loop.back()).Distance(end(e))) <= Precision::Confusion();
        });
        ASSERT_NE(pos, pending.end());
        auto edge = *pos;
        if (end(loop.back()).Distance(end(edge)) < end(loop.back()).Distance(start(edge)))
            edge.Reverse();
        gap = std::max(gap, end(loop.back()).Distance(start(edge)));
        loop.push_back(edge);
        pending.erase(pos);
    }
    gap = std::max(gap, end(loop.back()).Distance(start(loop.front())));
    EXPECT_LE(gap, Precision::Confusion());
    constexpr double target = 1e-5;
    // Reproduce BRepFill_Filling's plate and approximation separately. OCCT
    // exposes G0Error on the public maker, but hides MakeApprox::ApproxError.
    GeomPlate_BuildPlateSurface plate(3, 15, 3, 1e-8, target, 1e-3, 1e-3, false);
    for (const auto& e : loop) {
        const Handle(Adaptor3d_Curve) c = new BRepAdaptor_Curve(e);
        plate.Add(new BRepFill_CurveConstraint(c, 0, 15, target));
    }
    plate.SetNbBounds(4);
    plate.Perform();
    ASSERT_TRUE(plate.IsDone());
    TColgp_SequenceOfXY uv;
    TColgp_SequenceOfXYZ xyz;
    plate.Disc2dContour(4, uv);
    plate.Disc3dContour(4, 0, xyz);
    GeomPlate_PlateG0Criterion criterion(uv, xyz, std::max(target, 10 * plate.G0Error()));
    GeomPlate_MakeApprox approx(plate.Surface(), criterion, target, 16, 8);
    BRepOffsetAPI_MakeFilling old(3, 15, 3, false, 1e-8, target, 1e-3, 1e-3, 8, 16);
    for (const auto& e : loop)
        old.Add(e, GeomAbs_C0, true);
    auto t = Clock::now();
    old.Build();
    const double old_ms = elapsed(t);
    ASSERT_TRUE(old.IsDone());
    std::cout << file << " gap_mm=" << gap << " plate_mm=" << old.G0Error()
              << " approx_mm=" << approx.ApproxError()
              << " criterion_mm=" << approx.CriterionError() << " plate_path_ms=" << old_ms
              << " final_edge_mm=";
    for (const auto& e : loop) {
        auto& list = old.Generated(e);
        ASSERT_EQ(list.Extent(), 1);
        auto d = measure_curve_on_face(e, TopoDS::Edge(list.First()), TopoDS::Face(old.Shape()));
        ASSERT_TRUE(d);
        std::cout << d->distance << " ";
    }
    double plate_boundary = 0, approx_boundary = 0;
    for (int i = 1; i <= 4; ++i) {
        BRepAdaptor_Curve curve(loop[i - 1]);
        auto pc = plate.Curves2d()->Value(i);
        for (int j = 0; j <= 128; ++j) {
            auto parameter = curve.FirstParameter() +
                             (curve.LastParameter() - curve.FirstParameter()) * j / 128.;
            auto uvpoint = pc->Value(parameter);
            auto on_plate = plate.Surface()->Value(uvpoint.X(), uvpoint.Y());
            plate_boundary = std::max(plate_boundary, curve.Value(parameter).Distance(on_plate));
            approx_boundary =
                std::max(approx_boundary,
                         approx.Surface()->Value(uvpoint.X(), uvpoint.Y()).Distance(on_plate));
        }
    }
    std::cout << " plate_edge_sample_mm=" << plate_boundary
              << " approx_edge_sample_mm=" << approx_boundary
              << " plate_curvature_rate=" << curvature_variation(TopoDS::Face(old.Shape()));
    BRepOffsetAPI_MakeFilling refined(3, 31, 3, false, 1e-8, target, 1e-3, 1e-3, 10, 32);
    for (const auto& e : loop)
        refined.Add(e, GeomAbs_C0, true);
    t = Clock::now();
    refined.Build();
    const double refined_ms = elapsed(t);
    if (refined.IsDone()) {
        double worst = refined.G0Error();
        for (const auto& e : loop) {
            const auto& generated = refined.Generated(e);
            ASSERT_EQ(generated.Extent(), 1);
            const auto err = measure_curve_on_face(e, TopoDS::Edge(generated.First()),
                                                   TopoDS::Face(refined.Shape()));
            ASSERT_TRUE(err);
            worst = std::max(worst, err->distance);
        }
        std::cout << " refined_mm=" << worst << " refined_ms=" << refined_ms
                  << " refined_curvature_rate="
                  << curvature_variation(TopoDS::Face(refined.Shape()));
    }
    FillBoundaryFace candidate;
    t = Clock::now();
    ASSERT_TRUE(build_fill_boundary_face(loop, target, support, [] {}, candidate));
    std::cout << " direct_ms=" << elapsed(t) << " direct_edge_mm=";
    for (const auto& e : loop) {
        auto& list = candidate.history.Generated(e);
        ASSERT_EQ(list.Extent(), 1);
        auto d = measure_curve_on_face(e, TopoDS::Edge(list.First()), candidate.face);
        ASSERT_TRUE(d);
        EXPECT_LE(d->distance, 1e-7);
        std::cout << d->distance << " ";
    }
    const auto rate = curvature_variation(candidate.face);
    std::cout << " direct_curvature_rate=" << rate << std::endl;
    if (support == FillSupport::four_sided)
        EXPECT_LT(rate, .5);
    gp_Trsf shift;
    shift.SetTranslation(gp_Vec(1e7, -1e7, 1e7));
    std::vector<TopoDS_Edge> translated;
    for (const auto& e : loop)
        translated.push_back(TopoDS::Edge(BRepBuilderAPI_Transform(e, shift, true).Shape()));
    FillBoundaryFace far;
    ASSERT_TRUE(build_fill_boundary_face(translated, target, support, [] {}, far));
    for (const auto& e : translated) {
        const auto d =
            measure_curve_on_face(e, TopoDS::Edge(far.history.Generated(e).First()), far.face);
        ASSERT_TRUE(d);
        EXPECT_LT(d->distance, 1e-7);
    }
}
TEST(FillAccuracy, NarrowClearanceBoundsRepairAndFitAtLargeCoordinates) {
    using namespace geometry_features;
    for (double x : {0., 1e7}) {
        GeometryFeatureSpec spec;
        spec.operation = "SURFACE_FILL";
        std::vector<GeometryFeatureBuild> inputs;
        for (double y : {0., .0008}) {
            auto e = BRepBuilderAPI_MakeEdge(gp_Pnt(x, y, 0), gp_Pnt(x + 50, y, 0)).Edge();
            BRep_Builder().UpdateEdge(e, .004);
            GeometryFeatureBuild input;
            input.shape = e;
            inputs.push_back(input);
        }
        const auto policy = modeling_accuracy(spec, inputs, [] {});
        EXPECT_NEAR(policy.acceptance, .0002, 1e-8);
        EXPECT_LE(policy.repair, policy.acceptance);
        EXPECT_LE(policy.target, policy.acceptance);
    }
}
TEST(FillAccuracy, PeriodicSeamVerifiesBothPCurves) {
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(BRepPrimAPI_MakeCylinder(5, 12).Shape(), TopAbs_FACE, faces);
    unsigned seams = 0;
    for (int fi = 1; fi <= faces.Extent(); ++fi) {
        const auto& shape = faces(fi);
        const auto face = TopoDS::Face(shape);
        TopTools_IndexedMapOfShape edges;
        TopExp::MapShapes(face, TopAbs_EDGE, edges);
        for (int ei = 1; ei <= edges.Extent(); ++ei) {
            const auto& e = edges(ei);
            const auto edge = TopoDS::Edge(e);
            if (!BRep_Tool::IsClosed(edge, face))
                continue;
            auto d = measure_curve_on_face(edge, edge, face);
            ASSERT_TRUE(d);
            EXPECT_LT(d->distance, Precision::Confusion());
            ++seams;
        }
    }
    EXPECT_EQ(seams, 1u);
}
TEST(FillAccuracy, FourBoundaryConstructionStages) {
    compare_boundary("issue-4-fill.step", 1, FillSupport::ruled);
    compare_boundary("fill-four-splines.step", 3, FillSupport::four_sided);
}
}  // namespace
}  // namespace occccad::kernel
