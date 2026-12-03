// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CameraCapture from '@/components/CameraCapture';

function setMediaDevices(value: unknown) {
  Object.defineProperty(navigator, 'mediaDevices', { value, configurable: true });
}

function fakeStream() {
  const stop = vi.fn();
  return { stream: { getTracks: () => [{ stop }, { stop }] } as unknown as MediaStream, stop };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setMediaDevices(undefined);
});

describe('CameraCapture: live camera', () => {
  it('asks for the rear camera without audio and shows the preview', async () => {
    const { stream } = fakeStream();
    const getUserMedia = vi.fn().mockResolvedValue(stream);
    setMediaDevices({ getUserMedia });

    const { container } = render(<CameraCapture onCapture={vi.fn()} />);

    expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: 'environment' }, audio: false });
    await waitFor(() => expect(container.querySelector('video')!.srcObject).toBe(stream));
    expect(screen.getByRole('button', { name: /Capture/ })).toBeInTheDocument();
  });

  it('stops the camera when the component unmounts', async () => {
    const { stream, stop } = fakeStream();
    setMediaDevices({ getUserMedia: vi.fn().mockResolvedValue(stream) });
    const { container, unmount } = render(<CameraCapture onCapture={vi.fn()} />);
    await waitFor(() => expect(container.querySelector('video')!.srcObject).toBe(stream));

    unmount();

    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('stops a stream that arrives after the component has already unmounted', async () => {
    const { stream, stop } = fakeStream();
    let resolve!: (s: MediaStream) => void;
    setMediaDevices({ getUserMedia: vi.fn().mockReturnValue(new Promise((r) => (resolve = r))) });

    const { unmount } = render(<CameraCapture onCapture={vi.fn()} />);
    unmount();
    resolve(stream);

    await waitFor(() => expect(stop).toHaveBeenCalledTimes(2));
  });

  it('does nothing when Capture is pressed before the video has dimensions', async () => {
    const { stream } = fakeStream();
    setMediaDevices({ getUserMedia: vi.fn().mockResolvedValue(stream) });
    const onCapture = vi.fn();
    render(<CameraCapture onCapture={onCapture} />);

    fireEvent.click(screen.getByRole('button', { name: /Capture/ }));

    expect(onCapture).not.toHaveBeenCalled();
  });

  it('captures the current frame as a JPEG and hands over the blob', async () => {
    const { stream } = fakeStream();
    setMediaDevices({ getUserMedia: vi.fn().mockResolvedValue(stream) });
    const onCapture = vi.fn();
    const { container } = render(<CameraCapture onCapture={onCapture} />);
    const video = container.querySelector('video')!;
    Object.defineProperty(video, 'videoWidth', { value: 640 });
    Object.defineProperty(video, 'videoHeight', { value: 480 });

    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as never);
    const blob = new Blob(['jpg'], { type: 'image/jpeg' });
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => cb(blob));

    fireEvent.click(screen.getByRole('button', { name: /Capture/ }));

    expect(drawImage).toHaveBeenCalledWith(video, 0, 0);
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.95);
    expect(onCapture).toHaveBeenCalledWith(blob);
  });

  it('does not call onCapture when the canvas produces no blob', () => {
    setMediaDevices({ getUserMedia: vi.fn().mockResolvedValue(fakeStream().stream) });
    const onCapture = vi.fn();
    const { container } = render(<CameraCapture onCapture={onCapture} />);
    Object.defineProperty(container.querySelector('video')!, 'videoWidth', { value: 640 });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => cb(null));

    fireEvent.click(screen.getByRole('button', { name: /Capture/ }));

    expect(onCapture).not.toHaveBeenCalled();
    // And it says so, instead of leaving a button that seems to do nothing.
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't capture that photo");
  });

  it('clears that message on the next attempt, and a good frame is handed over', () => {
    setMediaDevices({ getUserMedia: vi.fn().mockResolvedValue(fakeStream().stream) });
    const onCapture = vi.fn();
    const { container } = render(<CameraCapture onCapture={onCapture} />);
    Object.defineProperty(container.querySelector('video')!, 'videoWidth', { value: 640 });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never);
    const blob = new Blob(['jpg'], { type: 'image/jpeg' });
    const toBlob = vi
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementationOnce((cb) => cb(null))
      .mockImplementationOnce((cb) => cb(blob));

    fireEvent.click(screen.getByRole('button', { name: /Capture/ }));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Capture/ }));

    expect(toBlob).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onCapture).toHaveBeenCalledWith(blob);
  });
});

describe('CameraCapture: fallback', () => {
  it('uses the device camera input when getUserMedia is unavailable', () => {
    setMediaDevices(undefined);
    const { container } = render(<CameraCapture onCapture={vi.fn()} />);

    expect(screen.getByText(/Live camera isn't available/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Capture/ })).not.toBeInTheDocument();
    const input = container.querySelector('input[type=file]')!;
    expect(input).toHaveAttribute('accept', 'image/*');
    expect(input).toHaveAttribute('capture', 'environment');
  });

  it('falls back when permission is denied', async () => {
    setMediaDevices({ getUserMedia: vi.fn().mockRejectedValue(new Error('NotAllowedError')) });
    render(<CameraCapture onCapture={vi.fn()} />);
    expect(await screen.findByText(/Live camera isn't available/)).toBeInTheDocument();
  });

  it('hands the chosen photo to onCapture', async () => {
    setMediaDevices(undefined);
    const onCapture = vi.fn();
    const { container } = render(<CameraCapture onCapture={onCapture} />);
    const file = new File(['x'], 'list.png', { type: 'image/png' });

    await userEvent.upload(container.querySelector('input[type=file]')!, file);

    expect(onCapture).toHaveBeenCalledWith(file);
  });
});
