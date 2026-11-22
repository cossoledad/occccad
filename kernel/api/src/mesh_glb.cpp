#include <occccad/kernel/mesh_glb.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstring>
#include <limits>
#include <sstream>
#include <stdexcept>
#include <string>

namespace occccad::kernel {
namespace {

void append_u32(std::vector<uint8_t>& output, const uint32_t value) {
    output.push_back(static_cast<uint8_t>(value));
    output.push_back(static_cast<uint8_t>(value >> 8U));
    output.push_back(static_cast<uint8_t>(value >> 16U));
    output.push_back(static_cast<uint8_t>(value >> 24U));
}

void append_float(std::vector<uint8_t>& output, const float value) {
    static_assert(sizeof(float) == sizeof(uint32_t));
    uint32_t bits = 0;
    // A reused face packet and a cold mesh can have opposite signs on an
    // exact zero normal or coordinate. Encode the same display value.
    if (value != 0.0f)
        std::memcpy(&bits, &value, sizeof(bits));
    append_u32(output, bits);
}

}  // namespace

void compute_mesh_normals(TessellationResult& mesh) {
    mesh.normals.assign(mesh.vertices.size(), {});
    auto& normals = mesh.normals;
    for (const auto& t : mesh.triangles) {
        if (t.v0 >= mesh.vertices.size() || t.v1 >= mesh.vertices.size() ||
            t.v2 >= mesh.vertices.size())
            throw std::invalid_argument("GLB triangle index");
        const auto &a = mesh.vertices[t.v0], &b = mesh.vertices[t.v1], &c = mesh.vertices[t.v2];
        const Vec3 u{b.x - a.x, b.y - a.y, b.z - a.z}, v{c.x - a.x, c.y - a.y, c.z - a.z};
        const Vec3 n{u.y * v.z - u.z * v.y, u.z * v.x - u.x * v.z, u.x * v.y - u.y * v.x};
        for (auto id : {t.v0, t.v1, t.v2}) {
            normals[id].x += n.x;
            normals[id].y += n.y;
            normals[id].z += n.z;
        }
    }
    for (auto& n : normals) {
        const auto length = std::sqrt(n.x * n.x + n.y * n.y + n.z * n.z);
        if (length > 0) {
            n.x /= length;
            n.y /= length;
            n.z /= length;
        } else {
            n = {0, 0, 1};
        }
    }
}

std::vector<uint8_t> make_glb(const TessellationResult& mesh, const std::string& association_json) {
    if (mesh.triangles.empty() && mesh.edges.empty() && mesh.topology_vertices.empty()) {
        throw std::invalid_argument("cannot encode an empty mesh as GLB");
    }

    std::size_t edge_points = 0, edge_segments = 0;
    for (const auto& edge : mesh.edges) {
        if (!edge.local_id || edge.local_id > std::numeric_limits<uint32_t>::max())
            throw std::invalid_argument("GLB edge locator");
        if (edge.points.size() < 2) continue;
        if (edge.points.size() > std::numeric_limits<uint32_t>::max() - edge_points)
            throw std::length_error("GLB edge vertex limit");
        edge_points += edge.points.size();
        edge_segments += edge.points.size() - 1;
    }
    const auto binary_bytes = (mesh.triangles.empty() ? 0 : mesh.vertices.size()*24 + mesh.triangles.size()*16)
        + edge_points*12 + edge_segments*12 + mesh.topology_vertices.size()*16 + mesh.edge_profile.size()*88;
    if (binary_bytes > std::numeric_limits<uint32_t>::max() - 28ULL)
        throw std::length_error("GLB exceeds its 32-bit container limit");
    std::vector<uint8_t> binary;
    binary.reserve(binary_bytes);
    std::vector<std::string> views, accessors;
    auto accessor = [&](size_t offset, size_t count, const char* type, int component,
                        const std::string& bounds = "") {
        const auto id = accessors.size();
        views.push_back("{\"buffer\":0,\"byteOffset\":" + std::to_string(offset) +
                        ",\"byteLength\":" + std::to_string(binary.size() - offset) + "}");
        accessors.push_back("{\"bufferView\":" + std::to_string(id) + ",\"componentType\":" +
                            std::to_string(component) + ",\"count\":" + std::to_string(count) +
                            ",\"type\":\"" + type + "\"" + bounds + "}");
        return id;
    };
    auto points = [&](size_t count, const auto& visit) {
        size_t offset = binary.size();
        std::array<double, 3> lo{}, hi{};
        bool first = true;
        visit([&](const Vec3& v) {
            if (first) {
                lo = hi = {v.x, v.y, v.z};
                first = false;
            }
            const double values[]{v.x, v.y, v.z};
            for (int i = 0; i < 3; ++i) {
                if (!std::isfinite(values[i]) || !std::isfinite(static_cast<float>(values[i])))
                    throw std::invalid_argument("nonfinite GLB position");
                lo[i] = std::min(lo[i], values[i]);
                hi[i] = std::max(hi[i], values[i]);
                append_float(binary, static_cast<float>(values[i]));
            }
        });
        for (auto* bound : {&lo, &hi})
            for (auto& value : *bound)
                if (value == 0.0) value = 0.0;
        std::ostringstream bounds;
        bounds.precision(std::numeric_limits<double>::max_digits10);
        bounds << ",\"min\":[" << lo[0] << ',' << lo[1] << ',' << lo[2] << "],\"max\":[" << hi[0]
               << ',' << hi[1] << ',' << hi[2] << ']';
        return accessor(offset, count, "VEC3", 5126, bounds.str());
    };
    std::ostringstream primitives;
    bool has_primitive = false;
    size_t offset = 0;
    if (!mesh.triangles.empty()) {
        if (mesh.vertices.empty())
            throw std::invalid_argument("GLB faces require positions");
        const auto positions = points(mesh.vertices.size(), [&](const auto& emit) {
            for (const auto& v : mesh.vertices) emit(v);
        });
        if (mesh.normals.size() != mesh.vertices.size())
            throw std::invalid_argument("GLB missing snapshot normals");
        const auto& normals = mesh.normals;
        const auto normal_offset = binary.size();
        for (const auto& n : normals) {
            if (!std::isfinite(n.x) || !std::isfinite(n.y) || !std::isfinite(n.z))
                throw std::invalid_argument("nonfinite GLB normal");
            append_float(binary, n.x);
            append_float(binary, n.y);
            append_float(binary, n.z);
        }
        const auto normal_accessor = accessor(normal_offset, normals.size(), "VEC3", 5126);
        offset = binary.size();
        for (const auto& t : mesh.triangles) {
            if (t.v0 >= mesh.vertices.size() || t.v1 >= mesh.vertices.size() ||
                t.v2 >= mesh.vertices.size())
                throw std::invalid_argument("GLB triangle index");
            append_u32(binary, t.v0);
            append_u32(binary, t.v1);
            append_u32(binary, t.v2);
        }
        const auto indices = accessor(offset, mesh.triangles.size() * 3, "SCALAR", 5125);
        if (mesh.face_ids.size() != mesh.triangles.size())
            throw std::invalid_argument("GLB face mapping count mismatch");
        offset = binary.size();
        for (auto id : mesh.face_ids) {
            if (id == 0)
                throw std::invalid_argument("zero face locator");
            append_u32(binary, id);
        }
        const auto faces = accessor(offset, mesh.face_ids.size(), "SCALAR", 5125);
        primitives << "{\"attributes\":{\"POSITION\":" << positions
                   << ",\"NORMAL\":" << normal_accessor << "},\"indices\":" << indices
                   << ",\"mode\":4,\"extensions\":{\"OCCCCAD_cad\":{\"kind\":\"FACE\",\"localIds\":"
                   << faces << "}}}";
        has_primitive = true;
    }
    // One indexed LINES primitive keeps JSON/accessor overhead independent of edge count.
    if (edge_points) {
        const auto position = points(edge_points, [&](const auto& emit) {
            for (const auto& edge : mesh.edges)
                if (edge.points.size() >= 2)
                    for (const auto& point : edge.points) emit(point);
        });
        offset = binary.size();
        uint32_t base = 0;
        for (const auto& edge : mesh.edges) {
            if (edge.points.size() < 2) continue;
            for (size_t i = 1; i < edge.points.size(); ++i) {
                append_u32(binary, base + i - 1);
                append_u32(binary, base + i);
            }
            base += static_cast<uint32_t>(edge.points.size());
        }
        const auto line_indices = accessor(offset, edge_segments * 2, "SCALAR", 5125);
        offset = binary.size();
        for (const auto& edge : mesh.edges)
            for (size_t i = 1; i < edge.points.size(); ++i)
                append_u32(binary, edge.local_id);
        const auto ids = accessor(offset, edge_segments, "SCALAR", 5125);
        if (has_primitive)
            primitives << ',';
        primitives << "{\"attributes\":{\"POSITION\":" << position
                   << "},\"indices\":" << line_indices
                   << ",\"mode\":1,\"extensions\":{\"OCCCCAD_cad\":{\"kind\":\"EDGE\",\"localIds\":"
                   << ids << "}}}";
        has_primitive = true;
    }
    if (!mesh.topology_vertices.empty()) {
        const auto position = points(mesh.topology_vertices.size(), [&](const auto& emit) {
            for (const auto& vertex : mesh.topology_vertices) emit(vertex.point);
        });
        offset = binary.size();
        for (const auto& vertex : mesh.topology_vertices) {
            if (vertex.local_id == 0 || vertex.local_id > std::numeric_limits<uint32_t>::max())
                throw std::invalid_argument("GLB vertex locator");
            append_u32(binary, vertex.local_id);
        }
        const auto ids = accessor(offset, mesh.topology_vertices.size(), "SCALAR", 5125);
        if (has_primitive)
            primitives << ',';
        primitives
            << "{\"attributes\":{\"POSITION\":" << position
            << "},\"mode\":0,\"extensions\":{\"OCCCCAD_cad\":{\"kind\":\"VERTEX\",\"localIds\":"
            << ids << "}}}";
    }
    std::string edge_profile;
    if(!mesh.edge_profile.empty()) {
        const auto coordinates = [&](auto field) {
            return points(mesh.edge_profile.size()*2, [&](const auto& emit) {
                for (const auto& segment : mesh.edge_profile) {
                    emit(segment.first.*field);
                    emit(segment.second.*field);
                }
            });
        };
        using Endpoint = decltype(mesh.edge_profile.front().first);
        const auto position = coordinates(&Endpoint::point);
        const auto a = coordinates(&Endpoint::normal_a);
        const auto b = coordinates(&Endpoint::normal_b);
        offset=binary.size();
        for(const auto& segment:mesh.edge_profile) {
            if(!segment.local_id||static_cast<uint32_t>(segment.kind)>6||segment.quality>3)
                throw std::invalid_argument("GLB edge profile metadata");
            append_u32(binary,segment.local_id);append_u32(binary,segment.face_a);append_u32(binary,segment.face_b);
            append_u32(binary,static_cast<uint32_t>(segment.kind)|(segment.quality<<8));
        }
        const auto metadata=accessor(offset,mesh.edge_profile.size(),"VEC4",5125);
        edge_profile=",\"edgeProfile\":{\"schemaVersion\":1,\"source\":\"OCCT_EDGE_USE_V1\",\"positions\":"+std::to_string(position)
            +",\"normalA\":"+std::to_string(a)+",\"normalB\":"+std::to_string(b)+",\"metadata\":"+std::to_string(metadata)+"}";
    }
    const auto cad = std::string(
                         "{\"schemaVersion\":2,\"units\":\"mm\",\"coordinateSpace\":\"PART_LOCAL\","
                         "\"association\":") +
                     association_json + edge_profile + "}";
    std::ostringstream json_stream;
    json_stream << "{\"asset\":{\"version\":\"2.0\",\"generator\":\"occccad\"},\"extensionsUsed\":["
                   "\"OCCCCAD_cad\"],\"extensions\":{\"OCCCCAD_cad\":"
                << cad << "},\"buffers\":[{\"byteLength\":" << binary.size()
                << "}],\"bufferViews\":[";
    for (size_t i = 0; i < views.size(); ++i) {
        if (i)
            json_stream << ',';
        json_stream << views[i];
    }
    json_stream << "],\"accessors\":[";
    for (size_t i = 0; i < accessors.size(); ++i) {
        if (i)
            json_stream << ',';
        json_stream << accessors[i];
    }
    json_stream << "],\"meshes\":[{\"primitives\":[" << primitives.str()
                << "]}],\"nodes\":[{\"mesh\":0}],\"scenes\":[{\"nodes\":[0]}],\"scene\":0}";
    std::string json = json_stream.str();
    while ((json.size() % 4U) != 0U)
        json.push_back(' ');

    constexpr uint32_t kGlbHeaderSize = 12U;
    constexpr uint32_t kChunkHeaderSize = 8U;
    if (json.size() + binary.size() > std::numeric_limits<uint32_t>::max() - 28ULL)
        throw std::length_error("GLB exceeds its 32-bit container limit");
    const auto total_size = static_cast<uint32_t>(kGlbHeaderSize + kChunkHeaderSize + json.size() +
                                                  kChunkHeaderSize + binary.size());
    std::vector<uint8_t> output;
    output.reserve(total_size);
    append_u32(output, 0x46546c67U);
    append_u32(output, 2U);
    append_u32(output, total_size);
    append_u32(output, static_cast<uint32_t>(json.size()));
    append_u32(output, 0x4e4f534aU);
    output.insert(output.end(), json.begin(), json.end());
    append_u32(output, static_cast<uint32_t>(binary.size()));
    append_u32(output, 0x004e4942U);
    output.insert(output.end(), binary.begin(), binary.end());
    return output;
}

}  // namespace occccad::kernel
