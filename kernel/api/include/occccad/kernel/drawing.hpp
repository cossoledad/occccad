#pragma once
#include <occccad/kernel/kernel.hpp>
#include <optional>

namespace occccad::kernel {
struct DrawingEllipse {
    Vec2 center, major, minor;
    double start{}, end{};
};
struct DrawingCurve {
    std::string body_id;
    uint64_t local_edge{};  // scoped to the supplied immutable B-Rep
    uint64_t cylinder_face{};
    std::string silhouette_side;
    bool hidden{};
    std::string kind;
    std::vector<Vec2> points;
    Vec2 center;
    double radius{}, start{}, end{};
    std::optional<DrawingEllipse> ellipse;
    bool tangent{};
};
}  // namespace occccad::kernel
