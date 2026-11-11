// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.fn();
const prepareImage = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/lib/image', () => ({ prepareImage }));
vi.mock('@/components/CameraCapture', () => ({
  default: ({ onCapture }: { onCapture: (b: Blob) => void }) => (
    <button onClick={() => onCapture(new Blob(['x']))}>mock-shutter</button>
  ),
}));

import NewListForm from '@/components/NewListForm';

const fetchMock = vi.fn();
const prepared = { base64: 'AAAA', contentType: 'image/jpeg' as const, previewUrl: 'data:image/jpeg;base64,AAAA' };
const submit = () => screen.getByRole('button', { name: 'Read the list' });

async function pickUpload() {
  await userEvent.click(screen.getByRole('button', { name: /Upload scan/ }));
  const input = document.querySelector('input[type=file]') as HTMLInputElement;
  await userEvent.upload(input, new File(['x'], 'list.jpg', { type: 'image/jpeg' }));
}

beforeEach(() => {
  push.mockReset();
  fetchMock.mockReset();
  prepareImage.mockReset().mockResolvedValue(prepared);
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('NewListForm', () => {
  it('only enables submit once there is a name and an image', async () => {
    render(<NewListForm />);
    expect(submit()).toBeDisabled();

    await userEvent.type(screen.getByLabelText(/first name/i), 'Emma');
    expect(submit()).toBeDisabled();

    await pickUpload();
    expect(await screen.findByAltText(/Preview/)).toBeInTheDocument();
    expect(submit()).toBeEnabled();
  });

  it('posts the list and navigates to the returned URL', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ listUrl: '/lists/new-id' }) });
    render(<NewListForm />);
    await userEvent.type(screen.getByLabelText(/first name/i), 'Emma');
    await pickUpload();
    await userEvent.click(await waitFor(() => (expect(submit()).toBeEnabled(), submit())));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/lists/new-id'));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/lists');
    expect(JSON.parse(init.body)).toEqual({
      childName: 'Emma',
      image: { base64: 'AAAA', contentType: 'image/jpeg' },
      source: 'upload',
    });
  });

  it('records camera as the source when the photo came from the camera', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ listUrl: '/lists/x' }) });
    render(<NewListForm />);
    await userEvent.type(screen.getByLabelText(/first name/i), 'Emma');
    await userEvent.click(screen.getByRole('button', { name: /Take photo/ }));
    await userEvent.click(screen.getByRole('button', { name: 'mock-shutter' }));
    await userEvent.click(await waitFor(() => (expect(submit()).toBeEnabled(), submit())));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).source).toBe('camera');
  });

  it('shows the server error message and re-enables the button', async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ error: 'Image is too large' }) });
    render(<NewListForm />);
    await userEvent.type(screen.getByLabelText(/first name/i), 'Emma');
    await pickUpload();
    await userEvent.click(await waitFor(() => (expect(submit()).toBeEnabled(), submit())));

    expect(await screen.findByRole('alert')).toHaveTextContent('Image is too large');
    expect(submit()).toBeEnabled();
    expect(push).not.toHaveBeenCalled();
  });

  it('falls back to a generic message when the error response is not JSON', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => {
        throw new SyntaxError('Unexpected token <');
      },
    });
    render(<NewListForm />);
    await userEvent.type(screen.getByLabelText(/first name/i), 'Emma');
    await pickUpload();
    await userEvent.click(await waitFor(() => (expect(submit()).toBeEnabled(), submit())));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the list');
  });

  it('shows the message when the image cannot be read', async () => {
    prepareImage.mockRejectedValue(new Error("Couldn't read that image. Try a JPEG or PNG."));
    render(<NewListForm />);
    await pickUpload();
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't read that image");
    expect(submit()).toBeDisabled();
  });

  it('lets the user retake the photo', async () => {
    render(<NewListForm />);
    await pickUpload();
    await userEvent.click(await screen.findByRole('button', { name: 'Retake' }));
    expect(screen.getByRole('button', { name: /Upload scan/ })).toBeInTheDocument();
    expect(screen.queryByAltText(/Preview/)).not.toBeInTheDocument();
  });
});
