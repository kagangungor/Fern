use std::sync::Mutex;
use std::time::Duration;
use windows::core::Interface;
use windows::Graphics::Capture::{
    Direct3D11CaptureFrame, Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession,
};
use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Win32::Foundation::{HMODULE, HWND};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
use windows::Win32::Graphics::Direct3D11::{
    D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D, D3D11_CPU_ACCESS_READ,
    D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_READ, D3D11_SDK_VERSION,
    D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
};
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::System::WinRT::Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess};
use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;

/// Shared D3D11 + WinRT capture device reused across calls so transient devices do not leak
/// ~4 MB of driver-managed VRAM per capture session (#157).
struct SharedCaptureDevice {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    d3d: IDirect3DDevice,
}

// SAFETY: All callers initialize MTA COM (`ComGuard::mta()`) and serialize access via `CAPTURE_DEVICE`.
unsafe impl Send for SharedCaptureDevice {}

impl Drop for SharedCaptureDevice {
    fn drop(&mut self) {
        let _ = self.d3d.Close();
    }
}

impl SharedCaptureDevice {
    // SAFETY: Caller must have initialized MTA COM; output pointers are stack-owned `Option` out-parameters for `D3D11CreateDevice`.
    unsafe fn create() -> Option<Self> {
        let mut device = None;
        let mut context = None;
        D3D11CreateDevice(
            None,
            D3D_DRIVER_TYPE_HARDWARE,
            HMODULE::default(),
            D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            None,
            D3D11_SDK_VERSION,
            Some(&mut device),
            None,
            Some(&mut context),
        )
        .ok()?;
        let device: ID3D11Device = device?;
        let context: ID3D11DeviceContext = context?;
        let dxgi: IDXGIDevice = device.cast().ok()?;
        let d3d: IDirect3DDevice = CreateDirect3D11DeviceFromDXGIDevice(&dxgi).ok()?.cast().ok()?;
        Some(Self { device, context, d3d })
    }

    // SAFETY: Caller holds `CAPTURE_DEVICE` lock and `self.device` is a live `ID3D11Device` COM interface.
    unsafe fn is_healthy(&self) -> bool {
        self.device.GetDeviceRemovedReason().is_ok()
    }
}

static CAPTURE_DEVICE: Mutex<Option<SharedCaptureDevice>> = Mutex::new(None);

struct PoolGuard(Direct3D11CaptureFramePool);
impl Drop for PoolGuard {
    fn drop(&mut self) {
        let _ = self.0.Close();
    }
}

struct SessionGuard(GraphicsCaptureSession);
impl Drop for SessionGuard {
    fn drop(&mut self) {
        let _ = self.0.Close();
    }
}

struct FrameGuard(Direct3D11CaptureFrame);
impl Drop for FrameGuard {
    fn drop(&mut self) {
        let _ = self.0.Close();
    }
}

pub fn capture_window_bgra(hwnd: HWND) -> Option<(Vec<u8>, u32, u32)> {
    let _com = crate::utils::ComGuard::mta();
    // SAFETY: `_com` initializes MTA COM for the enclosing scope; `CAPTURE_DEVICE` serializes D3D11 access; mapped staging rows are bounded by `width * 4` and `height` and unmapped before dropping resources.
    unsafe {
        if !GraphicsCaptureSession::IsSupported().ok()? {
            return None;
        }
        let interop = windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>().ok()?;
        let item: GraphicsCaptureItem = interop.CreateForWindow(hwnd).ok()?;
        let size = item.Size().ok()?;
        if size.Width < 16 || size.Height < 16 {
            return None;
        }

        let mut guard = CAPTURE_DEVICE.lock().ok()?;
        let needs_new = guard.as_ref().is_none_or(|d| !d.is_healthy());
        if needs_new {
            *guard = SharedCaptureDevice::create();
        }
        let shared = guard.as_ref()?;

        let pool = PoolGuard(
            Direct3D11CaptureFramePool::CreateFreeThreaded(
                &shared.d3d,
                DirectXPixelFormat::B8G8R8A8UIntNormalized,
                1,
                size,
            )
            .ok()?,
        );
        let session = SessionGuard(pool.0.CreateCaptureSession(&item).ok()?);
        let _ = session.0.SetIsCursorCaptureEnabled(false);
        let _ = session.0.SetIsBorderRequired(false);
        session.0.StartCapture().ok()?;

        let mut frame = None;
        for _ in 0..25 {
            if let Ok(f) = pool.0.TryGetNextFrame() {
                frame = Some(FrameGuard(f));
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        let result = frame.and_then(|frame| {
            let content = frame.0.ContentSize().ok()?;
            let texture: ID3D11Texture2D = frame
                .0
                .Surface()
                .ok()?
                .cast::<IDirect3DDxgiInterfaceAccess>()
                .ok()?
                .GetInterface()
                .ok()?;
            let mut desc = D3D11_TEXTURE2D_DESC::default();
            texture.GetDesc(&mut desc);
            desc.Usage = D3D11_USAGE_STAGING;
            desc.BindFlags = 0;
            desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
            desc.MiscFlags = 0;
            let mut staging = None;
            shared.device.CreateTexture2D(&desc, None, Some(&mut staging)).ok()?;
            let staging = staging?;
            shared.context.CopyResource(&staging, &texture);

            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            shared.context.Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped)).ok()?;
            let width = (content.Width.max(0) as u32).min(desc.Width);
            let height = (content.Height.max(0) as u32).min(desc.Height);
            let mut out = Vec::with_capacity((width * height * 4) as usize);
            for row in 0..height as usize {
                let src = std::slice::from_raw_parts(
                    (mapped.pData as *const u8).add(row * mapped.RowPitch as usize),
                    width as usize * 4,
                );
                out.extend_from_slice(src);
            }
            shared.context.Unmap(&staging, 0);
            Some((out, width, height))
        });
        drop(session);
        drop(pool);
        shared.context.Flush();
        result
    }
}
