#pragma once
#include <occccad/kernel/kernel.hpp>

namespace occccad::kernel {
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
};
}  // namespace occccad::kernel
