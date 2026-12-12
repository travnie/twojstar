#include "image.h"

#include <windows.h>

#include <objbase.h>
#include <wincodec.h>
#include <wrl/client.h>

#include <cstring>

namespace starfetch::win {

using Microsoft::WRL::ComPtr;

namespace {

constexpr size_t kMaxInputBytes = 32u * 1024 * 1024;
constexpr UINT kMaxSide = 12000;  // Reject decompression bombs before allocating pixels.
constexpr int kMaxShrinkSteps = 12;

struct Pixels {
    UINT width = 0;
    UINT height = 0;
    std::vector<uint8_t> bgr;  // 24 bpp, tightly packed rows.
};

std::string hr_text(const char* what, HRESULT hr) {
    char buf[16];
    wsprintfA(buf, "0x%08lX", static_cast<unsigned long>(hr));
    return std::string(what) + " failed (" + buf + ")";
}

// Crops, scales and flattens transparency onto white.
HRESULT render(IWICImagingFactory* factory, IWICBitmapSource* source, const ScalePlan& plan, Pixels& out) {
    ComPtr<IWICBitmapSource> current = source;
    ComPtr<IWICBitmapClipper> clipper;
    UINT w = 0, h = 0;
    HRESULT hr = source->GetSize(&w, &h);
    if (FAILED(hr)) return hr;
    if (plan.crop_w != static_cast<int>(w) || plan.crop_h != static_cast<int>(h)) {
        hr = factory->CreateBitmapClipper(&clipper);
        if (FAILED(hr)) return hr;
        const WICRect rect{plan.crop_x, plan.crop_y, plan.crop_w, plan.crop_h};
        hr = clipper->Initialize(current.Get(), &rect);
        if (FAILED(hr)) return hr;
        current = clipper;
    }
    ComPtr<IWICBitmapScaler> scaler;
    if (plan.out_w != plan.crop_w || plan.out_h != plan.crop_h) {
        hr = factory->CreateBitmapScaler(&scaler);
        if (FAILED(hr)) return hr;
        hr = scaler->Initialize(current.Get(), static_cast<UINT>(plan.out_w), static_cast<UINT>(plan.out_h),
                                WICBitmapInterpolationModeHighQualityCubic);
        if (FAILED(hr)) return hr;
        current = scaler;
    }
    ComPtr<IWICFormatConverter> converter;
    hr = factory->CreateFormatConverter(&converter);
    if (FAILED(hr)) return hr;
    hr = converter->Initialize(current.Get(), GUID_WICPixelFormat32bppBGRA, WICBitmapDitherTypeNone, nullptr, 0.0,
                               WICBitmapPaletteTypeCustom);
    if (FAILED(hr)) return hr;

    out.width = static_cast<UINT>(plan.out_w);
    out.height = static_cast<UINT>(plan.out_h);
    const UINT stride = out.width * 4;
    std::vector<uint8_t> bgra(static_cast<size_t>(stride) * out.height);
    hr = converter->CopyPixels(nullptr, stride, static_cast<UINT>(bgra.size()), bgra.data());
    if (FAILED(hr)) return hr;

    out.bgr.resize(static_cast<size_t>(out.width) * out.height * 3);
    const size_t count = static_cast<size_t>(out.width) * out.height;
    for (size_t i = 0; i < count; ++i) {
        const unsigned alpha = bgra[i * 4 + 3];
        for (size_t c = 0; c < 3; ++c) {
            out.bgr[i * 3 + c] = static_cast<uint8_t>((bgra[i * 4 + c] * alpha + 255u * (255u - alpha) + 127u) / 255u);
        }
    }
    return S_OK;
}

HRESULT encode_jpeg(IWICImagingFactory* factory, const Pixels& pixels, float quality, std::vector<uint8_t>& out) {
    ComPtr<IStream> stream;
    HRESULT hr = CreateStreamOnHGlobal(nullptr, TRUE, &stream);
    if (FAILED(hr)) return hr;
    ComPtr<IWICBitmapEncoder> encoder;
    hr = factory->CreateEncoder(GUID_ContainerFormatJpeg, nullptr, &encoder);
    if (FAILED(hr)) return hr;
    hr = encoder->Initialize(stream.Get(), WICBitmapEncoderNoCache);
    if (FAILED(hr)) return hr;
    ComPtr<IWICBitmapFrameEncode> frame;
    ComPtr<IPropertyBag2> options;
    hr = encoder->CreateNewFrame(&frame, &options);
    if (FAILED(hr)) return hr;
    wchar_t name[] = L"ImageQuality";
    PROPBAG2 property{};
    property.pstrName = name;
    VARIANT value;
    VariantInit(&value);
    value.vt = VT_R4;
    value.fltVal = quality;
    hr = options->Write(1, &property, &value);
    if (FAILED(hr)) return hr;
    hr = frame->Initialize(options.Get());
    if (FAILED(hr)) return hr;
    hr = frame->SetSize(pixels.width, pixels.height);
    if (FAILED(hr)) return hr;
    WICPixelFormatGUID format = GUID_WICPixelFormat24bppBGR;
    hr = frame->SetPixelFormat(&format);
    if (FAILED(hr)) return hr;
    if (format != GUID_WICPixelFormat24bppBGR) return E_UNEXPECTED;
    hr = frame->WritePixels(pixels.height, pixels.width * 3, static_cast<UINT>(pixels.bgr.size()),
                            const_cast<BYTE*>(pixels.bgr.data()));
    if (FAILED(hr)) return hr;
    hr = frame->Commit();
    if (FAILED(hr)) return hr;
    hr = encoder->Commit();
    if (FAILED(hr)) return hr;

    STATSTG stat{};
    hr = stream->Stat(&stat, STATFLAG_NONAME);
    if (FAILED(hr)) return hr;
    out.resize(static_cast<size_t>(stat.cbSize.QuadPart));
    LARGE_INTEGER zero{};
    hr = stream->Seek(zero, STREAM_SEEK_SET, nullptr);
    if (FAILED(hr)) return hr;
    ULONG read = 0;
    hr = stream->Read(out.data(), static_cast<ULONG>(out.size()), &read);
    if (FAILED(hr)) return hr;
    return read == out.size() ? S_OK : E_FAIL;
}

}  // namespace

ComScope::ComScope() {
    // RPC_E_CHANGED_MODE: COM already initialized with another model - usable, not ours to undo.
    owned_ = SUCCEEDED(CoInitializeEx(nullptr, COINIT_MULTITHREADED));
}

ComScope::~ComScope() {
    if (owned_) CoUninitialize();
}

bool fit_image(const void* data, size_t size, const ArtLimits& limits, FittedImage& out, std::string& error) {
    out = {};
    if (!data || size == 0 || size > kMaxInputBytes) {
        error = "image data empty or too large";
        return false;
    }
    ComPtr<IWICImagingFactory> factory;
    HRESULT hr = CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&factory));
    if (FAILED(hr)) {
        error = hr_text("WIC startup", hr);
        return false;
    }
    ComPtr<IWICStream> stream;
    hr = factory->CreateStream(&stream);
    if (SUCCEEDED(hr)) {
        // WIC only reads from this buffer.
        hr = stream->InitializeFromMemory(static_cast<BYTE*>(const_cast<void*>(data)), static_cast<DWORD>(size));
    }
    ComPtr<IWICBitmapDecoder> decoder;
    if (SUCCEEDED(hr)) {
        hr = factory->CreateDecoderFromStream(stream.Get(), nullptr, WICDecodeMetadataCacheOnDemand, &decoder);
    }
    ComPtr<IWICBitmapFrameDecode> frame;
    if (SUCCEEDED(hr)) hr = decoder->GetFrame(0, &frame);
    UINT width = 0, height = 0;
    if (SUCCEEDED(hr)) hr = frame->GetSize(&width, &height);
    GUID container{};
    if (SUCCEEDED(hr)) hr = decoder->GetContainerFormat(&container);
    if (FAILED(hr)) {
        error = hr_text("image decoding", hr);
        return false;
    }
    if (width == 0 || height == 0 || width > kMaxSide || height > kMaxSide) {
        error = "unsupported image dimensions";
        return false;
    }

    ScalePlan plan = plan_scale(static_cast<int>(width), static_cast<int>(height), size, limits);
    const bool portable = container == GUID_ContainerFormatJpeg || container == GUID_ContainerFormatPng;
    if (!plan.reencode && portable) {
        const auto* bytes = static_cast<const uint8_t*>(data);
        out.bytes.assign(bytes, bytes + size);
        out.width = static_cast<int>(width);
        out.height = static_cast<int>(height);
        return true;
    }

    for (int step = 0; step <= kMaxShrinkSteps; ++step) {
        Pixels pixels;
        hr = render(factory.Get(), frame.Get(), plan, pixels);
        if (FAILED(hr)) {
            error = hr_text("image scaling", hr);
            return false;
        }
        for (const float quality : jpeg_quality_steps()) {
            std::vector<uint8_t> encoded;
            hr = encode_jpeg(factory.Get(), pixels, quality, encoded);
            if (FAILED(hr)) {
                error = hr_text("JPEG encoding", hr);
                return false;
            }
            if (encoded.size() <= limits.max_bytes) {
                out.bytes = std::move(encoded);
                out.width = static_cast<int>(pixels.width);
                out.height = static_cast<int>(pixels.height);
                out.reencoded = true;
                return true;
            }
        }
        if (plan.out_w <= 64 || plan.out_h <= 64) break;
        plan = shrink_step(plan);
    }
    error = "cannot fit the image under the byte limit";
    return false;
}

void* decode_bitmap(const void* data, size_t size, int max_side) {
    if (!data || size == 0 || size > kMaxInputBytes || max_side <= 0) return nullptr;
    ComPtr<IWICImagingFactory> factory;
    ComPtr<IWICStream> stream;
    ComPtr<IWICBitmapDecoder> decoder;
    ComPtr<IWICBitmapFrameDecode> frame;
    ComPtr<IWICBitmapScaler> scaler;
    ComPtr<IWICFormatConverter> converter;
    HRESULT hr = CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&factory));
    if (SUCCEEDED(hr)) hr = factory->CreateStream(&stream);
    if (SUCCEEDED(hr)) {
        hr = stream->InitializeFromMemory(static_cast<BYTE*>(const_cast<void*>(data)), static_cast<DWORD>(size));
    }
    if (SUCCEEDED(hr)) {
        hr = factory->CreateDecoderFromStream(stream.Get(), nullptr, WICDecodeMetadataCacheOnDemand, &decoder);
    }
    if (SUCCEEDED(hr)) hr = decoder->GetFrame(0, &frame);
    UINT width = 0, height = 0;
    if (SUCCEEDED(hr)) hr = frame->GetSize(&width, &height);
    if (FAILED(hr) || width == 0 || height == 0 || width > kMaxSide || height > kMaxSide) return nullptr;

    const UINT longest = width > height ? width : height;
    const UINT box = static_cast<UINT>(max_side);
    const UINT w = longest <= box ? width : (width * box / longest ? width * box / longest : 1);
    const UINT h = longest <= box ? height : (height * box / longest ? height * box / longest : 1);
    hr = factory->CreateBitmapScaler(&scaler);
    if (SUCCEEDED(hr)) hr = scaler->Initialize(frame.Get(), w, h, WICBitmapInterpolationModeHighQualityCubic);
    if (SUCCEEDED(hr)) hr = factory->CreateFormatConverter(&converter);
    if (SUCCEEDED(hr)) {
        hr = converter->Initialize(scaler.Get(), GUID_WICPixelFormat32bppPBGRA, WICBitmapDitherTypeNone, nullptr, 0.0,
                                   WICBitmapPaletteTypeCustom);
    }
    if (FAILED(hr)) return nullptr;

    BITMAPINFO info{};
    info.bmiHeader.biSize = sizeof info.bmiHeader;
    info.bmiHeader.biWidth = static_cast<LONG>(w);
    info.bmiHeader.biHeight = -static_cast<LONG>(h);  // Top-down, as WIC writes.
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    info.bmiHeader.biCompression = BI_RGB;
    void* bits = nullptr;
    const HBITMAP bitmap = CreateDIBSection(nullptr, &info, DIB_RGB_COLORS, &bits, nullptr, 0);
    if (!bitmap) return nullptr;
    if (FAILED(converter->CopyPixels(nullptr, w * 4, w * 4 * h, static_cast<BYTE*>(bits)))) {
        DeleteObject(bitmap);
        return nullptr;
    }
    return bitmap;
}

}  // namespace starfetch::win
