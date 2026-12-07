package com.kestrel.user.application;

import org.springframework.stereotype.Component;

import javax.imageio.ImageIO;
import javax.imageio.ImageReader;
import javax.imageio.stream.ImageInputStream;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Iterator;

/**
 * Security-hardened image validator and normalizer for profile avatars:
 * - Detects format strictly from magic bytes (PNG, JPEG, WebP) — never trusts filename or Content-Type.
 * - Rejects SVG, HTML, GIF, BMP, or arbitrary files.
 * - Reads pixel dimensions from headers BEFORE decoding to prevent decompression bombs.
 * - Center-crops and re-encodes into a clean square PNG (strips EXIF, GPS, and appended payloads).
 */
@Component
public class AvatarImageProcessor {

    public enum DetectedFormat {
        PNG, JPEG, WEBP
    }

    public record Dimensions(int width, int height) {
    }

    public static final class AvatarProcessingException extends RuntimeException {
        private final String reasonTag;
        private final String errorCode;

        public AvatarProcessingException(String reasonTag, String errorCode, String message) {
            super(message);
            this.reasonTag = reasonTag;
            this.errorCode = errorCode;
        }

        public String reasonTag() {
            return reasonTag;
        }

        public String errorCode() {
            return errorCode;
        }
    }

    public byte[] validateAndReencodeToSquarePng(byte[] rawBytes, int maxDimensionPx, int outputSizePx) {
        DetectedFormat format = detectFormatByMagicBytes(rawBytes);
        Dimensions dims = inspectDimensionsBeforeDecode(rawBytes, format);

        if (dims.width() <= 0 || dims.height() <= 0) {
            throw new AvatarProcessingException(
                    "decode_failed",
                    "AVATAR_INVALID_IMAGE",
                    "Avatar image has invalid pixel dimensions"
            );
        }
        if (dims.width() > maxDimensionPx || dims.height() > maxDimensionPx) {
            throw new AvatarProcessingException(
                    "dimensions_exceeded",
                    "AVATAR_DIMENSIONS_EXCEEDED",
                    "Avatar image dimensions (" + dims.width() + "x" + dims.height()
                            + ") exceed maximum allowed " + maxDimensionPx + "x" + maxDimensionPx
            );
        }

        BufferedImage decoded = decodeSafely(rawBytes, format, maxDimensionPx);
        BufferedImage square = centerCropAndResize(decoded, outputSizePx);

        try (ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            boolean written = ImageIO.write(square, "png", out);
            if (!written) {
                throw new AvatarProcessingException(
                        "decode_failed",
                        "AVATAR_ENCODE_FAILED",
                        "Failed to re-encode avatar image"
                );
            }
            return out.toByteArray();
        } catch (IOException ex) {
            throw new AvatarProcessingException(
                    "decode_failed",
                    "AVATAR_ENCODE_FAILED",
                    "Failed to re-encode avatar image"
            );
        }
    }

    public DetectedFormat detectFormatByMagicBytes(byte[] bytes) {
        if (bytes == null || bytes.length < 12) {
            throw new AvatarProcessingException(
                    "invalid_magic",
                    "AVATAR_INVALID_FORMAT",
                    "Avatar must be a valid PNG, JPEG, or WebP image"
            );
        }

        // PNG: 89 50 4E 47 0D 0A 1A 0A
        if (bytes[0] == (byte) 0x89
                && bytes[1] == 0x50
                && bytes[2] == 0x4E
                && bytes[3] == 0x47
                && bytes[4] == 0x0D
                && bytes[5] == 0x0A
                && bytes[6] == 0x1A
                && bytes[7] == 0x0A) {
            return DetectedFormat.PNG;
        }

        // JPEG: FF D8 FF
        if (bytes[0] == (byte) 0xFF && bytes[1] == (byte) 0xD8 && bytes[2] == (byte) 0xFF) {
            return DetectedFormat.JPEG;
        }

        // WebP: RIFF .... WEBP
        if (bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F'
                && bytes[8] == 'W' && bytes[9] == 'E' && bytes[10] == 'B' && bytes[11] == 'P') {
            return DetectedFormat.WEBP;
        }

        throw new AvatarProcessingException(
                "invalid_magic",
                "AVATAR_INVALID_FORMAT",
                "Unsupported image format; only PNG, JPEG, and WebP are accepted (SVG is not allowed)"
        );
    }

    public Dimensions inspectDimensionsBeforeDecode(byte[] bytes, DetectedFormat format) {
        return switch (format) {
            case PNG -> parsePngDimensions(bytes);
            case JPEG -> parseJpegDimensions(bytes);
            case WEBP -> parseWebpDimensions(bytes);
        };
    }

    private Dimensions parsePngDimensions(byte[] bytes) {
        // PNG signature (8 bytes) + IHDR length (4 bytes) + "IHDR" (4 bytes) + width (4) + height (4) = 24 bytes
        if (bytes.length < 24
                || bytes[12] != 'I' || bytes[13] != 'H' || bytes[14] != 'D' || bytes[15] != 'R') {
            throw new AvatarProcessingException("decode_failed", "AVATAR_INVALID_IMAGE", "Corrupt PNG header");
        }
        int width = readInt32BE(bytes, 16);
        int height = readInt32BE(bytes, 20);
        return new Dimensions(width, height);
    }

    private Dimensions parseJpegDimensions(byte[] bytes) {
        int i = 2; // skip FF D8
        while (i + 4 <= bytes.length) {
            if (bytes[i] != (byte) 0xFF) {
                throw new AvatarProcessingException("decode_failed", "AVATAR_INVALID_IMAGE", "Corrupt JPEG stream");
            }
            while (i < bytes.length && bytes[i] == (byte) 0xFF) {
                i++;
            }
            if (i >= bytes.length) {
                break;
            }
            int marker = bytes[i] & 0xFF;
            i++;
            // Standalone markers without length
            if (marker == 0xD9 || marker == 0xDA) { // EOI or SOS
                break;
            }
            if (marker == 0x01 || (marker >= 0xD0 && marker <= 0xD7)) {
                continue;
            }
            if (i + 2 > bytes.length) {
                break;
            }
            int segmentLen = readUInt16BE(bytes, i);
            if (segmentLen < 2 || i + segmentLen > bytes.length) {
                throw new AvatarProcessingException("decode_failed", "AVATAR_INVALID_IMAGE", "Invalid JPEG segment length");
            }
            boolean isSof = (marker >= 0xC0 && marker <= 0xCF)
                    && marker != 0xC4 && marker != 0xC8 && marker != 0xCC;
            if (isSof) {
                if (segmentLen < 7) {
                    throw new AvatarProcessingException("decode_failed", "AVATAR_INVALID_IMAGE", "Truncated JPEG SOF header");
                }
                int height = readUInt16BE(bytes, i + 3);
                int width = readUInt16BE(bytes, i + 5);
                return new Dimensions(width, height);
            }
            i += segmentLen;
        }
        throw new AvatarProcessingException("decode_failed", "AVATAR_INVALID_IMAGE", "JPEG missing frame dimensions");
    }

    private Dimensions parseWebpDimensions(byte[] bytes) {
        if (bytes.length < 30) {
            throw new AvatarProcessingException("decode_failed", "AVATAR_INVALID_IMAGE", "Truncated WebP header");
        }
        String chunk = new String(bytes, 12, 4);
        if ("VP8X".equals(chunk)) {
            int widthMinusOne = (bytes[24] & 0xFF) | ((bytes[25] & 0xFF) << 8) | ((bytes[26] & 0xFF) << 16);
            int heightMinusOne = (bytes[27] & 0xFF) | ((bytes[28] & 0xFF) << 8) | ((bytes[29] & 0xFF) << 16);
            return new Dimensions(widthMinusOne + 1, heightMinusOne + 1);
        }
        if ("VP8 ".equals(chunk)) {
            // Lossy keyframe: signature 9D 01 2A at offset 23..25, then 16-bit LE width & height (masked to 14 bits)
            if ((bytes[23] & 0xFF) != 0x9D || (bytes[24] & 0xFF) != 0x01 || (bytes[25] & 0xFF) != 0x2A) {
                throw new AvatarProcessingException("decode_failed", "AVATAR_INVALID_IMAGE", "Invalid VP8 frame signature");
            }
            int width = ((bytes[26] & 0xFF) | ((bytes[27] & 0xFF) << 8)) & 0x3FFF;
            int height = ((bytes[28] & 0xFF) | ((bytes[29] & 0xFF) << 8)) & 0x3FFF;
            return new Dimensions(width, height);
        }
        if ("VP8L".equals(chunk)) {
            if ((bytes[20] & 0xFF) != 0x2F) {
                throw new AvatarProcessingException("decode_failed", "AVATAR_INVALID_IMAGE", "Invalid VP8L signature");
            }
            int b0 = bytes[21] & 0xFF;
            int b1 = bytes[22] & 0xFF;
            int b2 = bytes[23] & 0xFF;
            int b3 = bytes[24] & 0xFF;
            int width = (b0 | ((b1 & 0x3F) << 8)) + 1;
            int height = (((b1 & 0xC0) >> 6) | (b2 << 2) | ((b3 & 0x0F) << 10)) + 1;
            return new Dimensions(width, height);
        }
        throw new AvatarProcessingException("decode_failed", "AVATAR_INVALID_IMAGE", "Unsupported WebP chunk: " + chunk);
    }

    private BufferedImage decodeSafely(byte[] rawBytes, DetectedFormat format, int maxDimensionPx) {
        try (ImageInputStream iis = ImageIO.createImageInputStream(new ByteArrayInputStream(rawBytes))) {
            if (iis == null) {
                throw new AvatarProcessingException("decode_failed", "AVATAR_INVALID_IMAGE", "Unable to open image stream");
            }
            Iterator<ImageReader> readers = ImageIO.getImageReaders(iis);
            if (!readers.hasNext()) {
                String msg = format == DetectedFormat.WEBP
                        ? "WebP decoding requires an ImageIO WebP codec on the runtime classpath; please upload PNG or JPEG"
                        : "Unable to decode avatar image";
                throw new AvatarProcessingException("decode_failed", "AVATAR_DECODE_UNSUPPORTED", msg);
            }
            ImageReader reader = readers.next();
            try {
                reader.setInput(iis, true, true);
                int readerW = reader.getWidth(0);
                int readerH = reader.getHeight(0);
                if (readerW <= 0 || readerH <= 0 || readerW > maxDimensionPx || readerH > maxDimensionPx) {
                    throw new AvatarProcessingException(
                            "dimensions_exceeded",
                            "AVATAR_DIMENSIONS_EXCEEDED",
                            "Avatar image dimensions exceed maximum allowed " + maxDimensionPx + "x" + maxDimensionPx
                    );
                }
                BufferedImage img = reader.read(0);
                if (img == null) {
                    throw new AvatarProcessingException("decode_failed", "AVATAR_INVALID_IMAGE", "Image decoding returned empty result");
                }
                return img;
            } finally {
                reader.dispose();
            }
        } catch (AvatarProcessingException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new AvatarProcessingException("decode_failed", "AVATAR_INVALID_IMAGE", "Failed to decode avatar image");
        }
    }

    private static BufferedImage centerCropAndResize(BufferedImage source, int outputSizePx) {
        int srcW = source.getWidth();
        int srcH = source.getHeight();
        int side = Math.min(srcW, srcH);
        int cropX = (srcW - side) / 2;
        int cropY = (srcH - side) / 2;

        BufferedImage output = new BufferedImage(outputSizePx, outputSizePx, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = output.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            g.drawImage(source, 0, 0, outputSizePx, outputSizePx, cropX, cropY, cropX + side, cropY + side, null);
        } finally {
            g.dispose();
        }
        return output;
    }

    private static int readInt32BE(byte[] b, int offset) {
        return ((b[offset] & 0xFF) << 24)
                | ((b[offset + 1] & 0xFF) << 16)
                | ((b[offset + 2] & 0xFF) << 8)
                | (b[offset + 3] & 0xFF);
    }

    private static int readUInt16BE(byte[] b, int offset) {
        return ((b[offset] & 0xFF) << 8) | (b[offset + 1] & 0xFF);
    }
}
