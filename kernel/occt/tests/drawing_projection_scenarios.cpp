#include <BRepAlgoAPI_Cut.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_MakePolygon.hxx>
#include <BRepBuilderAPI_MakeWire.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRepPrimAPI_MakePrism.hxx>
#include <HLRAlgo_EdgeIterator.hxx>
#include <HLRBRep_Algo.hxx>
#include <HLRBRep_Data.hxx>
#include <HLRTopoBRep_OutLiner.hxx>
#include <TopTools_MapOfShape.hxx>
#include <TopoDS.hxx>
#include <gp_Circ.hxx>
#include <gp_Circ2d.hxx>
#include <gp_Elips2d.hxx>
#include <gp_Pln.hxx>

#include <gtest/gtest.h>

#include "internal/drawing_projection.hpp"

#include <cmath>
#include <map>

namespace {
struct Source {
    std::string occurrence;
    std::string role;
    TopoDS_Edge edge;
};
struct Trace {
    Handle(HLRBRep_Algo) algo = new HLRBRep_Algo;
    std::map<std::pair<std::string, std::string>, TopoDS_Edge> inputs;
    void add(const TopoDS_Shape& shape, const Source& source) {
        algo->Add(shape);
        inputs.emplace(std::make_pair(source.occurrence, source.role), source.edge);
    }
    void run(const gp_Dir& normal = gp::DZ()) {
        algo->Projector(HLRAlgo_Projector(gp_Ax2(gp::Origin(), normal, gp::DX())));
        algo->Update();
        algo->Hide();
    }
    HLRBRep_EdgeData* resolve(const std::string& path, const std::string& role) const {
        const auto it = inputs.find({path, role});
        if (it == inputs.end())
            return nullptr;
        // A direct, unique source match is sufficient for these fixtures.
        // Synthetic outlines, substituted edges and inseparable coincident copies fail closed.
        for (const auto& pair : inputs)
            if (pair.first != it->first && pair.second.IsSame(it->second))
                return nullptr;
        auto ds = algo->DataStructure();
        const auto index = ds->EdgeMap().FindIndex(it->second);
        if (!index)
            return nullptr;
        auto& data = ds->EDataArray().ChangeValue(index);
        return data.Vertical() ? nullptr : &data;
    }
};
using Intervals = std::vector<std::pair<double, double>>;
Intervals intervals(HLRBRep_EdgeData& edge, bool hidden = false) {
    HLRAlgo_EdgeIterator it;
    Intervals result;
    double a, b;
    float ta, tb;
    if (hidden) {
        for (it.InitHidden(edge.Status()); it.MoreHidden(); it.NextHidden()) {
            it.Hidden(a, ta, b, tb);
            result.emplace_back(a, b);
        }
    } else {
        for (it.InitVisible(edge.Status()); it.MoreVisible(); it.NextVisible()) {
            it.Visible(a, ta, b, tb);
            result.emplace_back(a, b);
        }
    }
    return result;
}
TEST(DrawingProjection, HoleChangesRadiusAndViewDirection) {
    for (const double radius : {2., 3.}) {
        // Author the rim as the inner wire of a plate. Rebuild the role from
        // the generating operation, never by looking up a circle by radius.
        BRepBuilderAPI_MakePolygon outer;
        for (auto p :
             {gp_Pnt(-10, -10, 0), gp_Pnt(10, -10, 0), gp_Pnt(10, 10, 0), gp_Pnt(-10, 10, 0)})
            outer.Add(p);
        outer.Close();
        const auto rim =
            BRepBuilderAPI_MakeEdge(gp_Circ(gp_Ax2(gp_Pnt(1, 2, 0), gp::DZ()), radius)).Edge();
        BRepBuilderAPI_MakeFace face(outer.Wire());
        face.Add(TopoDS::Wire(BRepBuilderAPI_MakeWire(rim).Wire().Reversed()));
        BRepPrimAPI_MakePrism plate(face.Face(), gp_Vec(0, 0, -3));
        Trace front;
        front.add(plate.Shape(), {"root", "hole:rim", rim});
        front.run();
        auto* edge = front.resolve("root", "hole:rim");
        ASSERT_NE(edge, nullptr);
        ASSERT_EQ(edge->Geometry().GetType(), GeomAbs_Circle);
        EXPECT_FALSE(intervals(*edge).empty());
        const auto circle = edge->Geometry().Circle();
        EXPECT_NEAR(circle.Radius(), radius, 1e-7);
        EXPECT_NEAR(circle.Location().Distance(gp_Pnt2d(1, 2)), 0, 1e-7);
        Trace oblique;
        oblique.add(plate.Shape(), {"root", "hole:rim", rim});
        oblique.run(gp_Dir(0, 1, 1));
        auto* tilted = oblique.resolve("root", "hole:rim");
        // A projected ellipse or a split rim must not supply a circle constraint.
        EXPECT_EQ(tilted, nullptr);
        auto& outline = oblique.algo->ShapeBounds(1).Shape()->DataStructure();
        ASSERT_TRUE(outline.EdgeHasSplE(rim));
        const auto& pieces = outline.EdgeSplE(rim);
        ASSERT_GT(pieces.Extent(), 1);
        auto data = oblique.algo->DataStructure();
        for (const auto& piece : pieces) {
            EXPECT_TRUE(outline.NewSOldS(piece).IsSame(rim));
            const auto index = data->EdgeMap().FindIndex(piece);
            ASSERT_NE(index, 0);
            auto& curve = data->EDataArray().ChangeValue(index).Geometry();
            ASSERT_EQ(curve.GetType(), GeomAbs_Ellipse);
            const auto ellipse = curve.Ellipse();
            EXPECT_NEAR(ellipse.MajorRadius(), radius, 1e-7);
            EXPECT_NEAR(ellipse.MinorRadius(), radius / std::sqrt(2.), 1e-7);
        }
    }
}
TEST(DrawingProjection, OcclusionChangesIntervalsNotSupport) {
    const auto line = BRepBuilderAPI_MakeEdge(gp_Pnt(0, 0, 0), gp_Pnt(12, 0, 0)).Edge();
    for (int step = 0; step < 3; ++step) {
        Trace view;
        view.add(line, {"part", "edge", line});
        if (step == 1)
            view.algo->Add(BRepPrimAPI_MakeBox(gp_Pnt(4, -1, 1), 4, 2, 2).Shape());
        view.run();
        auto* e = view.resolve("part", "edge");
        ASSERT_NE(e, nullptr);
        auto seen = intervals(*e);
        auto hidden = intervals(*e, true);
        ASSERT_EQ(seen.size(), step == 1 ? 2u : 1u);
        ASSERT_EQ(hidden.size(), step == 1 ? 1u : 0u);
        EXPECT_NEAR(seen.front().first, 0., 1e-6);
        EXPECT_NEAR(seen.back().second, 12., 1e-6);
        if (step == 1) {
            EXPECT_NEAR(hidden.front().first, 4., 1e-6);
            EXPECT_NEAR(hidden.front().second, 8., 1e-6);
            EXPECT_NEAR(seen.front().second, 4., 1e-6);
            EXPECT_NEAR(seen.back().first, 8., 1e-6);
        }
    }
}
TEST(DrawingProjection, OccurrenceAndCollapsedDirection) {
    const auto a = BRepBuilderAPI_MakeEdge(gp_Pnt(0, 0, 0), gp_Pnt(0, 5, 0)).Edge();
    gp_Trsf translate;
    translate.SetTranslation(gp_Vec(7, 0, 0));
    const auto b = TopoDS::Edge(a.Moved(TopLoc_Location(translate)));
    Trace both;
    both.add(b, {"B", "edge", b});
    both.add(a, {"A", "edge", a});
    both.run();
    auto* first = both.resolve("A", "edge");
    auto* second = both.resolve("B", "edge");
    ASSERT_NE(first, nullptr);
    ASSERT_NE(second, nullptr);
    EXPECT_NEAR(first->Geometry().Value(0).Distance(second->Geometry().Value(0)), 7, 1e-7);
    Trace one;
    one.add(b, {"B", "edge", b});
    one.run();
    EXPECT_EQ(one.resolve("A", "edge"), nullptr);
    Trace side;
    side.add(a, {"A", "edge", a});
    side.run(gp::DY());
    EXPECT_EQ(side.resolve("A", "edge"), nullptr);
    Trace coincident;
    coincident.add(a, {"A", "edge", a});
    coincident.add(a, {"B", "edge", a});
    coincident.run();
    EXPECT_EQ(coincident.resolve("A", "edge"), nullptr);
}
TEST(DrawingProjection, SplitFaceRejectsAmbiguousHistory) {
    const auto face = BRepBuilderAPI_MakeFace(gp_Pln(gp::Origin(), gp::DZ()), -5, 5, -5, 5).Face();
    const auto cutter = BRepPrimAPI_MakeBox(gp_Pnt(-1, -6, -1), 2, 12, 2).Shape();
    BRepAlgoAPI_Cut cut(face, cutter);
    ASSERT_TRUE(cut.IsDone());
    const auto& children = cut.Modified(face);
    ASSERT_EQ(children.Extent(), 2);
    Trace view;
    view.algo->Add(cut.Shape());
    view.run();
    // Outlining may rebuild faces. Recover the pre-HLR shape before
    // traversing boolean history. Projected face equality alone is insufficient.
    auto& outline = view.algo->ShapeBounds(1).Shape()->DataStructure();
    TopTools_MapOfShape origins;
    auto& faces = view.algo->DataStructure()->FaceMap();
    for (int index = 1; index <= faces.Extent(); ++index) {
        const auto& projected = faces(index);
        origins.Add(outline.NewSOldS(projected));
    }
    for (const auto& child : children)
        EXPECT_TRUE(origins.Contains(child));
    // There is no unique successor for a reference to the entire original face.
    EXPECT_FALSE(view.algo->DataStructure()->FaceMap().Contains(face));
}
}  // namespace

TEST(DrawingProjection, IsometricAxesAndRim) {
    using occccad::kernel::detail::orthographic_projection;
    const double length = 30. * std::sqrt(2. / 3.);
    std::vector<gp_Vec2d> axes;
    for (const auto& tip : {gp_Pnt(30, 0, 0), gp_Pnt(0, -30, 0), gp_Pnt(0, 0, 30)}) {
        const auto edge = BRepBuilderAPI_MakeEdge(gp::Origin(), tip).Edge();
        const auto view = orthographic_projection({{"body", edge}}, "ISO", {});
        ASSERT_EQ(view.size(), 1u);
        ASSERT_EQ(view[0].kind, "LINE");
        const auto& p = view[0].points;
        const auto& end = std::hypot(p[0].x, p[0].y) > 1e-8 ? p[0] : p[1];
        gp_Vec2d axis(end.x, end.y);
        EXPECT_NEAR(axis.Magnitude(), length, 1e-7);
        for (const auto& other : axes)
            EXPECT_NEAR(axis.Dot(other), -length * length / 2, 1e-6);
        axes.push_back(axis);
    }
    EXPECT_GT(axes[0].X(), 0.);
    EXPECT_GT(axes[2].Y(), 0.);
    const auto rim = BRepBuilderAPI_MakeEdge(gp_Circ(gp::XOY(), 10)).Edge();
    const auto view = orthographic_projection({{"body", rim}}, "ISO", {});
    ASSERT_EQ(view.size(), 1u);
    ASSERT_TRUE(view[0].ellipse);
    const auto& e = *view[0].ellipse;
    EXPECT_NEAR(std::hypot(e.major.x, e.major.y), 10, 1e-7);
    EXPECT_NEAR(std::hypot(e.minor.x, e.minor.y), 10 / std::sqrt(3.), 1e-7);
    EXPECT_NEAR(e.end - e.start, 2 * std::acos(-1.), 1e-7);
    const auto arc = BRepBuilderAPI_MakeEdge(gp_Circ(gp::XOY(), 10), 0., 0.5).Edge();
    const auto partial = orthographic_projection({{"part", arc}}, "ISO", {});
    ASSERT_EQ(partial.size(), 1u);
    ASSERT_TRUE(partial.front().ellipse);
    const auto& span = *partial.front().ellipse;
    EXPECT_NEAR(span.end - span.start, 0.5, 1e-7);
}

TEST(DrawingProjection, IsometricThroughHolesHideBackRims) {
    using occccad::kernel::detail::orthographic_projection;
    BRepBuilderAPI_MakePolygon outer;
    for (auto p : {gp_Pnt(-45, -30, 0), gp_Pnt(45, -30, 0), gp_Pnt(45, 30, 0), gp_Pnt(-45, 30, 0)})
        outer.Add(p);
    outer.Close();
    BRepBuilderAPI_MakeFace face(outer.Wire());
    for (const auto& p : {gp::Origin(), gp_Pnt(-34, -20, 0), gp_Pnt(34, -20, 0), gp_Pnt(-34, 20, 0),
                          gp_Pnt(34, 20, 0)}) {
        auto rim =
            BRepBuilderAPI_MakeEdge(gp_Circ(gp_Ax2(p, gp::DZ()), p.X() == 0 ? 10 : 4)).Edge();
        face.Add(TopoDS::Wire(BRepBuilderAPI_MakeWire(rim).Wire().Reversed()));
    }
    // The sight line shifts by 20 mm along both X and Y. No rear rim is visible
    // through its own opening, or through any of the other four openings.
    BRepPrimAPI_MakePrism plate(face.Face(), gp_Vec(0, 0, 20));
    const auto view = orthographic_projection({{"plate", plate.Shape()}}, "ISO", {});
    double visible = 0, hidden = 0;
    for (const auto& edge : view) {
        if (!edge.ellipse)
            continue;
        (edge.hidden ? hidden : visible) += edge.ellipse->end - edge.ellipse->start;
    }
    EXPECT_NEAR(visible, 10 * std::acos(-1.), 1e-6);
    EXPECT_NEAR(hidden, visible, 1e-6);
    BRepPrimAPI_MakePrism thin(face.Face(), gp_Vec(0, 0, 2));
    double through = 0;
    for (const auto& edge : orthographic_projection({{"thin", thin.Shape()}}, "ISO", {}))
        if (edge.ellipse && !edge.hidden)
            through += edge.ellipse->end - edge.ellipse->start;
    EXPECT_GT(through, visible);
    EXPECT_LT(through, 2 * visible);
}

TEST(DrawingProjection, ProductionViewsAndOcclusion) {
    using occccad::kernel::detail::orthographic_projection;
    const auto hole = BRepBuilderAPI_MakeEdge(gp_Circ(gp::XOY(), 10)).Edge();
    const auto view = orthographic_projection({{"body", hole}}, "FRONT", {});
    ASSERT_EQ(view.size(), 1u);
    EXPECT_EQ(view.front().body_id, "body");
    EXPECT_EQ(view.front().local_edge, 1);
    EXPECT_EQ(view.front().kind, "CIRCLE");
    EXPECT_NEAR(view.front().radius, 10, 1e-7);
    const auto line = BRepBuilderAPI_MakeEdge(gp_Pnt(0, 0, 0), gp_Pnt(12, 0, 0)).Edge();
    const auto box = BRepPrimAPI_MakeBox(gp_Pnt(4, -1, 1), 4, 2, 2).Shape();
    const auto front = orthographic_projection({{"a", line}, {"b", box}}, "FRONT", {});
    int seen = 0, hidden = 0;
    for (const auto& c : front)
        if (c.body_id == "a")
            ++(c.hidden ? hidden : seen);
    EXPECT_EQ(seen, 2);
    EXPECT_EQ(hidden, 1);
    for (const auto& dir : {"RIGHT", "LEFT", "BACK", "TOP", "BOTTOM"})
        EXPECT_FALSE(orthographic_projection({{"b", box}}, dir, {}).empty());
    EXPECT_THROW(orthographic_projection({{"b", box}}, "FRONT", [] { return true; }),
                 std::runtime_error);
}

TEST(DrawingProjection, ClosedSurfaceSeamsAreNotDraftingEdges) {
    using occccad::kernel::detail::orthographic_projection;
    const auto rim = BRepBuilderAPI_MakeEdge(gp_Circ(gp::XOY(), 10)).Edge();
    BRepBuilderAPI_MakeFace face(BRepBuilderAPI_MakeWire(rim).Wire());
    BRepPrimAPI_MakePrism cylinder(face.Face(), gp_Vec(0, 0, 20));
    for (const auto& dir : {"LEFT", "RIGHT", "TOP", "BOTTOM"}) {
        const auto side = orthographic_projection({{"part", cylinder.Shape()}}, dir, {});
        const bool horizontal = std::string(dir) == "LEFT" || std::string(dir) == "RIGHT";
        size_t silhouettes = 0;
        for (const auto& c : side) {
            EXPECT_EQ(c.kind, "LINE") << dir;
            if (c.kind != "LINE")
                continue;
            const auto a = c.points.front(), b = c.points.back();
            if (std::abs(horizontal ? a.x - b.x : a.y - b.y) < 1e-6)
                continue;
            EXPECT_NEAR(std::abs(horizontal ? a.y : a.x), 10, 1e-7)
                << dir << " visible: " << !c.hidden;
            if (!c.hidden) {
                EXPECT_NE(c.cylinder_face, 0) << dir;
                EXPECT_EQ(c.local_edge, 0);
                EXPECT_FALSE(c.silhouette_side.empty());
                ++silhouettes;
            }
        }
        EXPECT_EQ(silhouettes, 2u) << dir;
    }
}

TEST(DrawingProjection, EdgeOnRimExtremaAndOccludedSilhouette) {
    using occccad::kernel::detail::orthographic_projection;
    const gp_Circ circle(gp::XOY(), 10);
    const auto arc = BRepBuilderAPI_MakeEdge(circle, -1., 1.).Edge();
    const auto rim = orthographic_projection({{"rim", arc}}, "TOP", {});
    ASSERT_EQ(rim.size(), 1u);
    ASSERT_EQ(rim.front().kind, "LINE");
    const auto& p = rim.front().points;
    EXPECT_NEAR(std::abs(p[0].x - p[1].x), 10 * (1 - std::cos(1.)), 1e-7);
    BRepBuilderAPI_MakeFace face(
        BRepBuilderAPI_MakeWire(BRepBuilderAPI_MakeEdge(circle).Edge()).Wire());
    BRepPrimAPI_MakePrism cylinder(face.Face(), gp_Vec(0, 0, 20));
    const auto block = BRepPrimAPI_MakeBox(gp_Pnt(8, 12, 6), 4, 4, 8).Shape();
    const auto curves =
        orthographic_projection({{"part", cylinder.Shape()}, {"cover", block}}, "TOP", {});
    int seen = 0, hidden = 0;
    for (const auto& c : curves)
        if (c.body_id == "part" && c.cylinder_face && c.silhouette_side == "RIGHT")
            ++(c.hidden ? hidden : seen);
    EXPECT_EQ(seen, 2);
    EXPECT_EQ(hidden, 1);
}

TEST(DrawingProjection, ObroundJoinsKeepTheOutline) {
    using occccad::kernel::detail::orthographic_projection;
    const double pi = std::acos(-1.);
    const gp_Ax2 end(gp_Pnt(20, 0, 0), gp::DZ());
    BRepBuilderAPI_MakeWire wire;
    wire.Add(BRepBuilderAPI_MakeEdge(gp_Pnt(0, -5, 0), gp_Pnt(20, -5, 0)).Edge());
    wire.Add(BRepBuilderAPI_MakeEdge(gp_Circ(end, 5), -pi / 2, pi / 2).Edge());
    wire.Add(BRepBuilderAPI_MakeEdge(gp_Pnt(20, 5, 0), gp_Pnt(0, 5, 0)).Edge());
    wire.Add(BRepBuilderAPI_MakeEdge(gp_Circ(gp::XOY(), 5), pi / 2, 3 * pi / 2).Edge());
    BRepBuilderAPI_MakeFace face(wire.Wire());
    BRepPrimAPI_MakePrism boss(face.Face(), gp_Vec(0, 0, 10));
    int joins = 0, silhouettes = 0;
    for (const auto& c : orthographic_projection({{"boss", boss.Shape()}}, "TOP", {})) {
        if (c.tangent) {
            ++joins;
            EXPECT_TRUE(c.local_edge);
            EXPECT_NEAR(c.points.front().x, c.points.back().x, 1.e-7);
        }
        if (c.cylinder_face) {
            ++silhouettes;
            EXPECT_FALSE(c.tangent);
        }
    }
    EXPECT_EQ(joins, 4);
    EXPECT_EQ(silhouettes, 2);
    for (const auto& c : orthographic_projection({{"boss", boss.Shape()}}, "FRONT", {}))
        EXPECT_FALSE(c.tangent);
}
