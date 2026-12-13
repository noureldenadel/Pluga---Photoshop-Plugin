import { describe, it, expect } from 'vitest';
import { getAspectRatioString } from '../src/sidepanel/sidepanel.js';
import { getSidePanelScopePlan, isImageDownload } from '../src/background.js';

describe('Pluga Extension Tests', () => {
  it('correctly formats aspect ratios for ingredients in sidepanel', () => {
    expect(getAspectRatioString(1920, 1080)).toBe('16:9');
    expect(getAspectRatioString(1000, 1000)).toBe('1:1');
    expect(getAspectRatioString(768, 1024)).toBe('3:4');
    expect(getAspectRatioString(500, 500, '1:1')).toBe('1:1');
    expect(getAspectRatioString(500, 500, '16:9')).toBe('16:9');
  });

  it('validates real background image download filtering logic', () => {
    expect(isImageDownload({ filename: 'generated_image.png', url: '', mime: '' })).toBe(true);
    expect(isImageDownload({ filename: 'photo.jpeg', url: '', mime: '' })).toBe(true);
    expect(isImageDownload({ filename: '', url: 'https://cdn.site/asset.webp?token=1', mime: '' })).toBe(true);
    expect(
      isImageDownload({
        filename: '',
        url: 'https://api.site/download?id=99',
        finalUrl: 'https://cdn.site/render.avif?sig=abc',
        mime: 'application/octet-stream',
      })
    ).toBe(true);
    expect(isImageDownload({ filename: 'blob_file', url: 'blob:https://site/123', mime: 'image/png' })).toBe(true);
    expect(isImageDownload({ filename: 'render_32bit.exr', url: '', mime: '' })).toBe(true);
    expect(isImageDownload({ filename: 'env_map.hdr', url: '', mime: '' })).toBe(true);
    expect(isImageDownload({ filename: 'document.pdf', url: 'https://site/document.pdf', mime: 'application/pdf' })).toBe(false);
    expect(isImageDownload({ filename: 'script.js', url: 'https://site/script.js', mime: 'text/javascript' })).toBe(false);
  });

  it('scopes side panel opening to selected tab without closing other opened tabs unless allPages is enabled', () => {
    expect(getSidePanelScopePlan(false, { id: 12, windowId: 1 })).toEqual({
      mode: 'tab',
      openOptions: { tabId: 12 },
      enableTabId: 12,
    });

    expect(getSidePanelScopePlan(false, { id: 24, windowId: 1 })).toEqual({
      mode: 'tab',
      openOptions: { tabId: 24 },
      enableTabId: 24,
    });

    expect(getSidePanelScopePlan(false, { windowId: 1 })).toEqual({
      mode: 'none',
    });

    expect(getSidePanelScopePlan(true, { id: 24, windowId: 3 })).toEqual({
      mode: 'global',
      openOptions: { windowId: 3 },
    });

    expect(getSidePanelScopePlan(true, { id: 24 })).toEqual({
      mode: 'global',
      openOptions: { tabId: 24 },
    });
  });
});
