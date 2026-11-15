/**
 * PrescriptionUploader Component — V1-502
 *
 * Implements:
 * - Camera, Gallery / File browse, and PDF selection
 * - Client-side image compression to ~1600px via HTML5 Canvas
 * - Real-time file preview, zoom modal, retake and retry
 * - Upload progress indicator and clear "Awaiting Pharmacist Review" message
 */

import { useState, useRef, type ReactElement, type ChangeEvent } from "react";
import {
  UploadCloud,
  Camera,
  FileText,
  CheckCircle2,
  AlertCircle,
  X,
  RefreshCw,
  Eye,
  FileCheck,
} from "lucide-react";
import { uploadPrescription, type UploadPrescriptionResponse } from "../api/prescriptions";

interface PrescriptionUploaderProps {
  orderId?: string;
  onUploadSuccess?: (result: UploadPrescriptionResponse) => void;
  className?: string;
}

/**
 * Resizes an image file to ~1600px max dimension maintaining aspect ratio
 * and returns a compressed JPEG Blob.
 */
async function compressImage(file: File, maxDimension: number = 1600): Promise<Blob> {
  // If it's a PDF, do not attempt canvas image compression
  if (file.type === "application/pdf") {
    return file;
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    const reader = new FileReader();

    reader.onload = (e) => {
      if (!e.target?.result) {
        return reject(new Error("Failed to read image file"));
      }
      img.src = e.target.result as string;
    };

    reader.onerror = () => reject(new Error("Failed to read file"));

    img.onload = () => {
      let width = img.width;
      let height = img.height;

      if (width > height) {
        if (width > maxDimension) {
          height = Math.round((height * maxDimension) / width);
          width = maxDimension;
        }
      } else {
        if (height > maxDimension) {
          width = Math.round((width * maxDimension) / height);
          height = maxDimension;
        }
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        return resolve(file); // fallback to raw file if canvas context unavailable
      }

      ctx.drawImage(img, 0, 0, width, height);

      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(blob);
          } else {
            resolve(file);
          }
        },
        "image/jpeg",
        0.88 // 88% quality gives sharp text for prescriptions with compact file size
      );
    };

    img.onerror = () => reject(new Error("Failed to decode image"));

    reader.readAsDataURL(file);
  });
}

export function PrescriptionUploader({
  orderId,
  onUploadSuccess,
  className = "",
}: PrescriptionUploaderProps): ReactElement {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isPdf, setIsPdf] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadSuccess, setUploadSuccess] = useState<UploadPrescriptionResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showZoomModal, setShowZoomModal] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const handleFileSelect = (e: ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    if (!file) return;

    setErrorMessage(null);

    // Validate size (max 10MB)
    if (file.size > 10 * 1024 * 1024) {
      setErrorMessage("File exceeds the 10 MB limit. Please select a smaller scan or photo.");
      return;
    }

    // Validate type
    const validTypes = ["image/jpeg", "image/jpg", "image/png", "application/pdf"];
    if (!validTypes.includes(file.type)) {
      setErrorMessage("Please select a JPEG, PNG, or PDF prescription file.");
      return;
    }

    setSelectedFile(file);
    setIsPdf(file.type === "application/pdf");

    if (file.type !== "application/pdf") {
      const url = URL.createObjectURL(file);
      setPreviewUrl(url);
    } else {
      setPreviewUrl(null);
    }
  };

  const handleRetake = (): void => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setSelectedFile(null);
    setPreviewUrl(null);
    setIsPdf(false);
    setErrorMessage(null);
    setUploadProgress(0);
    setUploadSuccess(null);
  };

  const handleUpload = async (): Promise<void> => {
    if (!selectedFile) return;

    setIsUploading(true);
    setErrorMessage(null);
    setUploadProgress(15);

    try {
      // 1. Compress image to ~1600px if it's a photo
      setUploadProgress(35);
      const readyBlob = await compressImage(selectedFile);

      // 2. Upload to server
      setUploadProgress(65);
      const res = await uploadPrescription(
        readyBlob,
        orderId,
        selectedFile.name.replace(/\.[^/.]+$/, "") + (isPdf ? ".pdf" : ".jpg")
      );

      setUploadProgress(100);
      setUploadSuccess(res);
      onUploadSuccess?.(res);
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to upload prescription. Please try again.";
      setErrorMessage(msg);
      setUploadProgress(0);
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div
      className={`rounded-xl border border-border bg-card p-5 text-card-foreground shadow-sm ${className}`}
    >
      {/* Hidden file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,application/pdf"
        className="hidden"
        onChange={handleFileSelect}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/jpeg,image/png"
        capture="environment"
        className="hidden"
        onChange={handleFileSelect}
      />

      <div className="flex items-center justify-between border-b border-border/50 pb-3 mb-4">
        <div>
          <h3 className="font-semibold text-foreground flex items-center gap-2">
            <FileCheck className="h-5 w-5 text-primary" />
            Upload Doctor&apos;s Prescription
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Prescriptions are safely verified by registered pharmacists in accordance with Drugs &
            Cosmetics Rules.
          </p>
        </div>
      </div>

      {/* State 1: Upload Success Message */}
      {uploadSuccess ? (
        <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 p-4 text-center">
          <div className="flex justify-center mb-2">
            <CheckCircle2 className="h-10 w-10 text-emerald-600 dark:text-emerald-400 animate-in zoom-in-75 duration-300" />
          </div>
          <h4 className="font-semibold text-emerald-800 dark:text-emerald-300">
            Prescription Uploaded Successfully
          </h4>
          <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-1 max-w-md mx-auto">
            Your prescription has been queued for verification. A licensed pharmacist will review it
            before your medicines are dispensed.
          </p>
          <div className="mt-4 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={handleRetake}
              className="text-xs font-medium text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 underline underline-offset-4"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Upload Different Prescription
            </button>
          </div>
        </div>
      ) : selectedFile ? (
        /* State 2: File Selected & Preview Mode */
        <div className="space-y-4">
          <div className="relative rounded-lg border border-border bg-muted/30 p-3 overflow-hidden flex flex-col items-center">
            {previewUrl && !isPdf ? (
              <div className="relative group max-h-64 overflow-hidden rounded border border-border/70">
                <img
                  src={previewUrl}
                  alt="Prescription preview"
                  className="max-h-60 object-contain rounded"
                />
                <button
                  type="button"
                  onClick={() => setShowZoomModal(true)}
                  className="absolute bottom-2 right-2 rounded-md bg-background/90 px-2.5 py-1 text-xs font-medium shadow backdrop-blur flex items-center gap-1 text-foreground hover:bg-background"
                >
                  <Eye className="h-3.5 w-3.5" /> Inspect Scan
                </button>
              </div>
            ) : (
              <div className="py-8 flex flex-col items-center justify-center text-center">
                <FileText className="h-14 w-14 text-primary/70 mb-2" />
                <span className="font-medium text-sm text-foreground">{selectedFile.name}</span>
                <span className="text-xs text-muted-foreground">
                  {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB • PDF Document
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={handleRetake}
              disabled={isUploading}
              className="absolute top-2 right-2 rounded-full bg-background/80 p-1 text-muted-foreground hover:text-destructive hover:bg-background transition shadow"
              title="Remove file"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Upload progress */}
          {isUploading && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>Optimizing & uploading...</span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-primary transition-all duration-300 rounded-full"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          {errorMessage && (
            <div className="rounded-md bg-destructive/10 border border-destructive/20 p-2.5 text-xs text-destructive flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Action buttons */}
          <div className="flex items-center gap-3 justify-end pt-1">
            <button
              type="button"
              onClick={handleRetake}
              disabled={isUploading}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-border text-foreground hover:bg-muted transition"
            >
              Retake / Cancel
            </button>
            <button
              type="button"
              onClick={handleUpload}
              disabled={isUploading}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 transition flex items-center gap-2 shadow-sm disabled:opacity-50"
            >
              {isUploading ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" /> Uploading...
                </>
              ) : (
                <>
                  <UploadCloud className="h-3.5 w-3.5" /> Submit for Pharmacist Review
                </>
              )}
            </button>
          </div>
        </div>
      ) : (
        /* State 3: Selection / Dropzone */
        <div className="space-y-4">
          <div
            onClick={() => fileInputRef.current?.click()}
            className="border-2 border-dashed border-border/80 hover:border-primary/60 transition rounded-xl p-6 text-center cursor-pointer bg-muted/10 hover:bg-muted/30 group"
          >
            <UploadCloud className="h-10 w-10 text-muted-foreground group-hover:text-primary transition mx-auto mb-2" />
            <p className="text-sm font-medium text-foreground">
              Click to browse or drag and drop prescription file
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              Supports JPEG, PNG photos or PDF scans (Max 10 MB)
            </p>
          </div>

          {/* Mobile-friendly action shortcuts */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="flex items-center justify-center gap-2 p-2.5 rounded-lg border border-border hover:bg-muted/50 text-xs font-medium text-foreground transition"
            >
              <Camera className="h-4 w-4 text-primary" />
              Take Photo
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center justify-center gap-2 p-2.5 rounded-lg border border-border hover:bg-muted/50 text-xs font-medium text-foreground transition"
            >
              <FileText className="h-4 w-4 text-primary" />
              Choose File / PDF
            </button>
          </div>

          {errorMessage && (
            <div className="rounded-md bg-destructive/10 border border-destructive/20 p-2.5 text-xs text-destructive flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}
        </div>
      )}

      {/* Modal for inspect scan */}
      {showZoomModal && previewUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200"
          onClick={() => setShowZoomModal(false)}
        >
          <div
            className="relative max-w-3xl max-h-[90vh] bg-background rounded-xl p-2 shadow-2xl overflow-auto border border-border"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setShowZoomModal(false)}
              className="absolute top-4 right-4 rounded-full bg-background/80 p-1.5 text-foreground hover:bg-background shadow z-10"
            >
              <X className="h-5 w-5" />
            </button>
            <img
              src={previewUrl}
              alt="Prescription enlarged scan"
              className="max-h-[85vh] w-auto mx-auto rounded"
            />
          </div>
        </div>
      )}
    </div>
  );
}
