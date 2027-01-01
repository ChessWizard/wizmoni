import { LAB_PAGE } from '@/core/sdk/protocol';

const arriving = new WeakMap<HTMLIFrameElement, { isTaken: boolean }>();

export function takePage(frame: HTMLIFrameElement): void {
  const page = arriving.get(frame);
  if (page) page.isTaken = true;
}

export function fillFrame(frame: HTMLIFrameElement): () => void {
  let isOff = false;
  const fill = () => {
    if (isOff) return;
    const page = arriving.get(frame);
    if (page?.isTaken) return frame.addEventListener('load', fill, { once: true });
    if (page) return;
    arriving.set(frame, { isTaken: false });
    frame.addEventListener('load', () => arriving.delete(frame), { once: true });
    frame.srcdoc = LAB_PAGE;
  };
  fill();
  return () => {
    isOff = true;
  };
}
