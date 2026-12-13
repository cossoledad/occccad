#pragma once
#include <TopoDS_Shape.hxx>

#include <occccad/kernel/drawing.hpp>

#include <functional>

namespace occccad::kernel::detail {
std::vector<DrawingCurve> orthographic_projection(
    const std::vector<std::pair<std::string, TopoDS_Shape>>& bodies, const std::string& direction,
    const std::function<bool()>& cancelled);
}
