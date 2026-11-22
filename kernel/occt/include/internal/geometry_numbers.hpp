#pragma once

#include <string>

namespace occccad::kernel::detail {
// Frozen OCCT geometry and native geometry may spell an exact zero in
// opposite ways. Keep every other number (including tiny nonzero values) and
// all topology encodings byte-exact. Separators cover the BREP and geometric
// evidence records produced here.
inline std::string canonical_geometry_numbers(std::string bytes) {
    const auto separator = [](char c) {
        return c == ' ' || c == '\n' || c == '\r' || c == '\t' || c == '|' || c == ',' || c == '=';
    };
    std::size_t src = 0, dest = 0;
    for (auto pos = bytes.find("-0"); pos != std::string::npos; pos = bytes.find("-0", pos + 2)) {
        if ((pos == 0 || separator(bytes[pos - 1])) &&
            (pos + 2 == bytes.size() || separator(bytes[pos + 2]))) {
            if (src != dest)
                std::char_traits<char>::move(bytes.data() + dest, bytes.data() + src, pos - src);
            dest += pos - src;
            src = pos + 1;
        }
    }
    if (src != dest) {
        std::char_traits<char>::move(bytes.data() + dest, bytes.data() + src, bytes.size() - src);
        bytes.resize(dest + bytes.size() - src);
    }
    return bytes;
}
}  // namespace occccad::kernel::detail
