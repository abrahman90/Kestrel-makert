import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, RotateCcw, Upload, ZoomIn, ZoomOut } from 'lucide-react';
import { AuthUserDto, kestrelApi, KestrelApiError } from '../../api/kestrelApi';
import {
  AVATAR_EXPORT_SIZE,
  MAX_AVATAR_DIMENSION,
  validateAvatarFile,
} from '../../utils/avatarHelpers';
import { Button, Modal } from '../ui/DesignSystem';

interface AvatarCropModalProps {
  open: boolean;
  onClose: () => void;
  onUploaded: (updatedUser: AuthUserDto) => void;
}

const CROP_VIEWPORT_SIZE = 240;

export function AvatarCropModal({ open, onClose, onUploaded }: AvatarCropModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  const [hasImage, setHasImage] = useState(false);
  const [imageDims, setImageDims] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; origX: number; origY: number } | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);

  const cleanupImage = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    imageRef.current = null;
    setHasImage(false);
    setImageDims(null);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    if (!open) {
      cleanupImage();
      setError(null);
      setUploading(false);
      setProgress(0);
    }
  }, [open, cleanupImage]);

  useEffect(() => () => cleanupImage(), [cleanupImage]);

  const clampOffset = useCallback(
    (nextX: number, nextY: number, currentZoom: number, dims: { w: number; h: number } | null) => {
      if (!dims) return { x: 0, y: 0 };
      const baseScale = Math.max(CROP_VIEWPORT_SIZE / dims.w, CROP_VIEWPORT_SIZE / dims.h);
      const drawW = dims.w * baseScale * currentZoom;
      const drawH = dims.h * baseScale * currentZoom;
      const maxX = Math.max(0, (drawW - CROP_VIEWPORT_SIZE) / 2);
      const maxY = Math.max(0, (drawH - CROP_VIEWPORT_SIZE) / 2);
      return {
        x: Math.max(-maxX, Math.min(maxX, nextX)),
        y: Math.max(-maxY, Math.min(maxY, nextY)),
      };
    },
    []
  );

  // Draw interactive cropper + live 64x64 preview
  useEffect(() => {
    const img = imageRef.current;
    const canvas = canvasRef.current;
    if (!hasImage || !img || !canvas || !imageDims) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = CROP_VIEWPORT_SIZE * dpr;
    canvas.height = CROP_VIEWPORT_SIZE * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#0F131A';
    ctx.fillRect(0, 0, CROP_VIEWPORT_SIZE, CROP_VIEWPORT_SIZE);

    const baseScale = Math.max(CROP_VIEWPORT_SIZE / imageDims.w, CROP_VIEWPORT_SIZE / imageDims.h);
    const drawW = imageDims.w * baseScale * zoom;
    const drawH = imageDims.h * baseScale * zoom;
    const dx = (CROP_VIEWPORT_SIZE - drawW) / 2 + offset.x;
    const dy = (CROP_VIEWPORT_SIZE - drawH) / 2 + offset.y;

    ctx.drawImage(img, dx, dy, drawW, drawH);

    // Subtle square rule-of-thirds & circular guide overlay
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(CROP_VIEWPORT_SIZE / 3, 0);
    ctx.lineTo(CROP_VIEWPORT_SIZE / 3, CROP_VIEWPORT_SIZE);
    ctx.moveTo((CROP_VIEWPORT_SIZE * 2) / 3, 0);
    ctx.lineTo((CROP_VIEWPORT_SIZE * 2) / 3, CROP_VIEWPORT_SIZE);
    ctx.moveTo(0, CROP_VIEWPORT_SIZE / 3);
    ctx.lineTo(CROP_VIEWPORT_SIZE, CROP_VIEWPORT_SIZE / 3);
    ctx.moveTo(0, (CROP_VIEWPORT_SIZE * 2) / 3);
    ctx.lineTo(CROP_VIEWPORT_SIZE, (CROP_VIEWPORT_SIZE * 2) / 3);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(41,98,255,0.75)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(CROP_VIEWPORT_SIZE / 2, CROP_VIEWPORT_SIZE / 2, CROP_VIEWPORT_SIZE / 2 - 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Update live 64x64 preview
    const preview = previewCanvasRef.current;
    if (preview) {
      const pSize = 64;
      preview.width = pSize * dpr;
      preview.height = pSize * dpr;
      const pCtx = preview.getContext('2d');
      if (pCtx) {
        pCtx.save();
        pCtx.scale(dpr, dpr);
        const ratio = pSize / CROP_VIEWPORT_SIZE;
        pCtx.drawImage(img, dx * ratio, dy * ratio, drawW * ratio, drawH * ratio);
        pCtx.restore();
      }
    }
  }, [hasImage, imageDims, zoom, offset]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    const check = await validateAvatarFile(file);
    if (!check.ok) {
      cleanupImage();
      setError(check.error);
      return;
    }

    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
        URL.revokeObjectURL(url);
        cleanupImage();
        setError('Image has invalid dimensions and could not be decoded.');
        return;
      }
      if (img.naturalWidth > MAX_AVATAR_DIMENSION || img.naturalHeight > MAX_AVATAR_DIMENSION) {
        URL.revokeObjectURL(url);
        cleanupImage();
        setError(
          `Image dimensions (${img.naturalWidth}×${img.naturalHeight}) exceed the maximum of ${MAX_AVATAR_DIMENSION}×${MAX_AVATAR_DIMENSION} pixels.`
        );
        return;
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
      objectUrlRef.current = url;
      imageRef.current = img;
      setImageDims({ w: img.naturalWidth, h: img.naturalHeight });
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      setHasImage(true);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      cleanupImage();
      setError('Could not decode the image file. Please select a valid PNG, JPEG, or WebP photo.');
    };
    img.src = url;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!hasImage) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      origX: offset.x,
      origY: offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragging || !dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    setOffset(
      clampOffset(dragStartRef.current.origX + dx, dragStartRef.current.origY + dy, zoom, imageDims)
    );
  };

  const handlePointerUp = () => {
    setDragging(false);
    dragStartRef.current = null;
  };

  const handleZoomChange = (nextZoom: number) => {
    const clamped = Math.max(1, Math.min(3, nextZoom));
    setZoom(clamped);
    setOffset((prev) => clampOffset(prev.x, prev.y, clamped, imageDims));
  };

  const handleUpload = async () => {
    const img = imageRef.current;
    if (!img || !imageDims) return;

    setUploading(true);
    setProgress(5);
    setError(null);

    try {
      const out = document.createElement('canvas');
      out.width = AVATAR_EXPORT_SIZE;
      out.height = AVATAR_EXPORT_SIZE;
      const ctx = out.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');

      const baseScale = Math.max(CROP_VIEWPORT_SIZE / imageDims.w, CROP_VIEWPORT_SIZE / imageDims.h);
      const drawW = imageDims.w * baseScale * zoom;
      const drawH = imageDims.h * baseScale * zoom;
      const dx = (CROP_VIEWPORT_SIZE - drawW) / 2 + offset.x;
      const dy = (CROP_VIEWPORT_SIZE - drawH) / 2 + offset.y;
      const ratio = AVATAR_EXPORT_SIZE / CROP_VIEWPORT_SIZE;

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, dx * ratio, dy * ratio, drawW * ratio, drawH * ratio);

      const blob = await new Promise<Blob | null>((resolve) =>
        out.toBlob((b) => resolve(b), 'image/png')
      );
      if (!blob) {
        throw new Error('Could not encode cropped image');
      }

      const updatedUser = await kestrelApi.uploadMyAvatar(blob, (pct) => setProgress(pct));
      onUploaded(updatedUser);
      onClose();
    } catch (err) {
      const msg =
        err instanceof KestrelApiError
          ? err.message
          : err instanceof Error
          ? err.message
          : 'Failed to upload profile picture';
      setError(msg);
    } finally {
      setUploading(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Change Profile Photo" maxWidth="max-w-md">
      <div className="space-y-4">
        <p className="text-xs text-[var(--text-secondary)]">
          Upload a PNG, JPEG, or WebP image (up to 2 MB). Your photo is cropped to a square and
          re-encoded cleanly on the server with metadata removed.
        </p>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={handleFileChange}
          className="hidden"
          aria-label="Choose profile picture file"
        />

        {!hasImage ? (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full py-10 px-4 rounded-lg border-2 border-dashed border-[var(--border-strong)] hover:border-[#2962FF] bg-[var(--bg-canvas)] flex flex-col items-center justify-center gap-2 text-center transition-colors cursor-pointer"
          >
            <div className="w-10 h-10 rounded-full bg-[#2962FF]/15 text-[#2962FF] flex items-center justify-center">
              <Upload className="w-5 h-5" />
            </div>
            <div className="text-xs font-semibold text-[var(--text-primary)]">
              Click to choose an image
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              PNG, JPEG, or WebP · Max 2 MB · Up to 4000×4000 px
            </div>
          </button>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row items-center justify-center gap-5">
              {/* Interactive Square Cropper */}
              <div className="space-y-1.5 text-center">
                <canvas
                  ref={canvasRef}
                  style={{ width: CROP_VIEWPORT_SIZE, height: CROP_VIEWPORT_SIZE, touchAction: 'none' }}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  className={`rounded-md border border-[var(--border-strong)] shadow-inner ${
                    dragging ? 'cursor-grabbing' : 'cursor-grab'
                  }`}
                />
                <div className="text-[10px] text-[var(--text-muted)]">
                  Drag image to center your crop
                </div>
              </div>

              {/* Live Square & Round Previews */}
              <div className="flex sm:flex-col items-center gap-3">
                <div className="text-center space-y-1">
                  <div className="text-[10px] font-medium text-[var(--text-muted)]">Preview</div>
                  <canvas
                    ref={previewCanvasRef}
                    style={{ width: 64, height: 64 }}
                    className="rounded-md border border-[var(--border-subtle)] shadow"
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                >
                  Choose another
                </Button>
              </div>
            </div>

            {/* Zoom Controls */}
            <div className="flex items-center gap-2.5 px-1">
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => handleZoomChange(zoom - 0.15)}
                className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <input
                type="range"
                min={1}
                max={3}
                step={0.05}
                value={zoom}
                onChange={(e) => handleZoomChange(Number(e.target.value))}
                aria-label="Crop zoom"
                className="flex-1 accent-[#2962FF] cursor-pointer"
              />
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => handleZoomChange(zoom + 0.15)}
                className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title="Reset framing"
                aria-label="Reset framing"
                onClick={() => {
                  setZoom(1);
                  setOffset({ x: 0, y: 0 });
                }}
                className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Upload Progress */}
        {uploading && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
              <span>Uploading & optimizing photo…</span>
              <span className="font-mono">{progress}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[var(--bg-canvas)] overflow-hidden">
              <div
                className="h-full bg-[#2962FF] transition-all duration-150"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        {/* Validation / Server Error */}
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 text-xs text-[#F23645] bg-[#F23645]/10 border border-[#F23645]/30 rounded px-3 py-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose} disabled={uploading}>
            Cancel
          </Button>
          <Button type="button" onClick={handleUpload} disabled={!hasImage || uploading}>
            {uploading ? 'Uploading…' : 'Upload Photo'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
