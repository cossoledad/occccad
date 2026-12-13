#include "internal/drawing_projection.hpp"

#include <BRep_Tool.hxx>
#include <HLRAlgo_EdgeIterator.hxx>
#include <HLRBRep_Algo.hxx>
#include <HLRBRep_Data.hxx>
#include <HLRBRep_FaceIterator.hxx>
#include <HLRTopoBRep_OutLiner.hxx>
#include <TopExp.hxx>
#include <TopoDS.hxx>
#include <gp_Circ2d.hxx>

#include <cmath>
#include <stdexcept>

namespace occccad::kernel::detail {
namespace {
gp_Ax2 frame(const std::string& view) {
    if (view == "FRONT")
        return {gp::Origin(), gp::DZ(), gp::DX()};
    if (view == "BACK")
        return {gp::Origin(), -gp::DZ(), -gp::DX()};
    if (view == "TOP")
        return {gp::Origin(), gp::DY(), gp::DX()};
    if (view == "BOTTOM")
        return {gp::Origin(), -gp::DY(), gp::DX()};
    if (view == "RIGHT")
        return {gp::Origin(), gp::DX(), -gp::DZ()};
    if (view == "LEFT")
        return {gp::Origin(), -gp::DX(), gp::DZ()};
    throw std::invalid_argument("Unknown drawing direction");
}
Vec2 point(const gp_Pnt2d& p) {
    return {p.X(), p.Y()};
}
constexpr size_t max_points = 120000;
void append(DrawingCurve& curve, const gp_Pnt2d& p, size_t& count) {
    if (++count > max_points)
        throw std::length_error("Projection point budget exceeded");
    curve.points.push_back(point(p));
}
// Use the 2D projected curve, including silhouette edges. Lines and circles
// stay analytic. Other curves are presentation-only sampled paths.
void sample(const HLRBRep_Curve& c, DrawingCurve& out, double a, double b, size_t& count,
            int depth = 0) {
    const auto pa = c.Value(a), pb = c.Value(b), pm = c.Value((a + b) / 2);
    const gp_Pnt2d chord((pa.X() + pb.X()) / 2, (pa.Y() + pb.Y()) / 2);
    if (depth < 3 || pm.Distance(chord) > 0.01) {
        if (depth >= 18)
            throw std::length_error("Projection curve subdivision limit");
        sample(c, out, a, (a + b) / 2, count, depth + 1);
        sample(c, out, (a + b) / 2, b, count, depth + 1);
    } else
        append(out, pb, count);
}
bool interval(const HLRBRep_Curve& c, DrawingCurve& out, double a, double b, size_t& count) {
    if (!std::isfinite(a) || !std::isfinite(b) || b <= a)
        return false;
    const auto p = c.Value(a), q = c.Value(b);
    if (c.GetType() == GeomAbs_Line) {
        if (p.Distance(q) < 1e-7)
            return false;
        out.kind = "LINE";
        append(out, p, count);
        append(out, q, count);
    } else if (c.GetType() == GeomAbs_Circle) {
        const auto circle = c.Circle();
        out.center = point(circle.Location());
        out.radius = circle.Radius();
        if (out.radius < 1e-7)
            return false;
        if (p.Distance(q) < 1e-7 && b - a > 3.14) {
            out.kind = "CIRCLE";
            return true;
        }
        if (p.Distance(q) < 1e-7)
            return false;
        out.kind = "ARC";
        auto angle = [&](const gp_Pnt2d& t) {
            return std::atan2(t.Y() - out.center.y, t.X() - out.center.x);
        };
        out.start = angle(p);
        out.end = angle(q);
        const auto mid = angle(c.Value((a + b) / 2));
        const double tau = 2 * std::acos(-1.);
        auto ccw = [&](double x) { return std::fmod(x + tau, tau); };
        if (ccw(mid - out.start) > ccw(out.end - out.start))
            std::swap(out.start, out.end);
        if (out.end <= out.start)
            out.end += tau;
    } else {
        out.kind = "POLYLINE";
        append(out, p, count);
        sample(c, out, a, b, count);
    }
    return true;
}
}  // namespace
std::vector<DrawingCurve> orthographic_projection(
    const std::vector<std::pair<std::string, TopoDS_Shape>>& bodies, const std::string& direction,
    const std::function<bool()>& cancelled) {
    const auto check = [&]() {
        if (cancelled && cancelled())
            throw std::runtime_error("Projection cancelled");
    };
    check();
    Handle(HLRBRep_Algo) algo = new HLRBRep_Algo;
    std::vector<TopTools_IndexedMapOfShape> edges(bodies.size());
    size_t total = 0;
    for (size_t i = 0; i < bodies.size(); ++i) {
        TopExp::MapShapes(bodies[i].second, TopAbs_EDGE, edges[i]);
        total += edges[i].Extent();
        if (total > 8000)
            throw std::length_error("Orthographic projection edge budget exceeded");
        algo->Add(bodies[i].second);
    }
    if (total == 0)
        throw std::invalid_argument("No drawable edges");
    algo->Projector(HLRAlgo_Projector(frame(direction)));
    algo->Update();
    check();
    algo->Hide();
    check();
    auto ds = algo->DataStructure();
    // A seam closes the surface parameter domain. Keep it only if this
    // projection actually uses it as a silhouette or another face boundary.
    std::vector<bool> seam(ds->EdgeMap().Extent() + 1), boundary(seam.size());
    HLRBRep_FaceIterator faces;
    for (int i = 1; i <= ds->NbFaces(); ++i) {
        check();
        const auto& face = TopoDS::Face(ds->FaceMap()(i));
        for (faces.InitEdge(ds->FDataArray().ChangeValue(i)); faces.MoreEdge(); faces.NextEdge()) {
            const int j = faces.Edge();
            if (faces.OutLine() || !BRep_Tool::IsClosed(TopoDS::Edge(ds->EdgeMap()(j)), face))
                boundary[j] = true;
            else
                seam[j] = true;
        }
    }
    std::vector<DrawingCurve> curves;
    size_t count = 0;
    for (int j = 1; j <= ds->EdgeMap().Extent(); ++j) {
        check();
        auto& data = ds->EDataArray().ChangeValue(j);
        if (data.Vertical() || (seam[j] && !boundary[j]))
            continue;
        const auto& projected = ds->EdgeMap()(j);
        DrawingCurve source;
        for (size_t i = 0; i < bodies.size(); ++i) {
            auto index = edges[i].FindIndex(projected);
            if (!index) {
                auto& history = algo->ShapeBounds(static_cast<int>(i + 1)).Shape()->DataStructure();
                const auto original = history.NewSOldS(projected);
                if (!original.IsNull())
                    index = edges[i].FindIndex(original);
            }
            if (index) {
                if (source.local_edge) {
                    source = {};
                    break;
                }
                source.local_edge = index;
                source.body_id = bodies[i].first;
            }
        }
        auto emit = [&](bool hidden, double a, double b) {
            if (curves.size() >= 30000)
                throw std::length_error("Projection interval budget exceeded");
            auto out = source;
            out.hidden = hidden;
            if (interval(data.Geometry(), out, a, b, count))
                curves.push_back(std::move(out));
        };
        HLRAlgo_EdgeIterator it;
        double a, b;
        float ta, tb;
        for (it.InitVisible(data.Status()); it.MoreVisible(); it.NextVisible()) {
            it.Visible(a, ta, b, tb);
            emit(false, a, b);
        }
        for (it.InitHidden(data.Status()); it.MoreHidden(); it.NextHidden()) {
            it.Hidden(a, ta, b, tb);
            emit(true, a, b);
        }
    }
    return curves;
}
}  // namespace occccad::kernel::detail
