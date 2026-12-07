#ifndef TYPED_ARRAYS_H
#define TYPED_ARRAYS_H

#include <emscripten/bind.h>
#include <emscripten/val.h>
#include <cstddef>
#include <cstdint>

// Copy out of the WASM heap. typed_memory_view aliases HEAP; slice() detaches
// the JS buffer so later malloc cannot overwrite the result.

inline emscripten::val copyFloat64(const double *data, size_t n)
{
    using namespace emscripten;
    if (n == 0)
        return val::global("Float64Array").new_(0);
    return val(typed_memory_view(n, data)).call<val>("slice");
}

inline emscripten::val copyFloat32(const float *data, size_t n)
{
    using namespace emscripten;
    if (n == 0)
        return val::global("Float32Array").new_(0);
    return val(typed_memory_view(n, data)).call<val>("slice");
}

inline emscripten::val copyInt32(const int32_t *data, size_t n)
{
    using namespace emscripten;
    if (n == 0)
        return val::global("Int32Array").new_(0);
    return val(typed_memory_view(n, data)).call<val>("slice");
}

#endif
