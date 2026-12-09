"use client";

import { Fragment, useState, useEffect, useCallback, useRef } from "react";
import { useChanged } from "@/hooks/useChanged";
import { useImageLoaded } from "@/hooks/useImageLoaded";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { useModalBehavior } from "@/hooks/useModalBehavior";
import { useIsClient } from "@/hooks/useIsClient";
import type { PhotoAuthor } from "@/lib/places/photo-credit";

interface CarouselImage {
  url: string;
  thumbnailUrl?: string;
  alt?: string;
  /** The short credit, used when no authors are given. */
  attribution?: string;
  /** Each author, linked to their profile when there is one. */
  authors?: PhotoAuthor[];
  /** The photo's own page on Google Maps. */
  mapsUri?: string;
}

interface ImageCarouselProps {
  images: CarouselImage[];
  initialIndex?: number;
  onClose: () => void;
  placeName?: string;
  /** The photos come from Google Maps, which is then named under each one. */
  fromGoogleMaps?: boolean;
}

export default function ImageCarousel({
  images,
  initialIndex = 0,
  onClose,
  placeName,
  fromGoogleMaps = false,
}: ImageCarouselProps) {
  const t = useTranslations("common.gallery");
  const tc = useTranslations("common.buttons");
  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  const [isZoomed, setIsZoomed] = useState(false);
  const [zoomScale, setZoomScale] = useState(1);
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [isAnimating, setIsAnimating] = useState(true);
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  // The portal needs document.body, so it renders in the browser only.
  const mounted = useIsClient();

  // Touch tracking refs
  const touchStartRef = useRef({ x: 0, y: 0, time: 0 });
  const lastTouchRef = useRef({ x: 0, y: 0 });
  const velocityRef = useRef(0);
  const imageRef = useRef<HTMLImageElement>(null);
  const thumbnailContainerRef = useRef<HTMLDivElement>(null);

  // Pinch zoom refs
  const initialPinchDistance = useRef(0);
  const initialZoomScale = useRef(1);
  const isPinching = useRef(false);

  // Escape, scroll lock, focus in and back, Tab kept inside (always open when rendered).
  const { panelRef: containerRef } = useModalBehavior({ isOpen: true, onClose });

  // Reset zoom when the image changes
  const imageChanged = useChanged(currentIndex);
  if (imageChanged) {
    setIsZoomed(false);
    setZoomScale(1);
    setPanOffset({ x: 0, y: 0 });
  }

  // Auto-scroll thumbnail into view when index changes
  useEffect(() => {
    if (thumbnailContainerRef.current) {
      const container = thumbnailContainerRef.current;
      const thumbnails = container.querySelectorAll('button');
      const activeThumbnail = thumbnails[currentIndex];

      if (activeThumbnail) {
        const containerRect = container.getBoundingClientRect();
        const thumbnailRect = activeThumbnail.getBoundingClientRect();

        // Calculate scroll position to center the thumbnail
        const scrollLeft = activeThumbnail.offsetLeft - (containerRect.width / 2) + (thumbnailRect.width / 2);

        container.scrollTo({
          left: scrollLeft,
          behavior: 'smooth'
        });
      }
    }
  }, [currentIndex]);

  // Entry animation
  useEffect(() => {
    const timer = setTimeout(() => setIsAnimating(false), 300);
    return () => clearTimeout(timer);
  }, []);

  const goToNext = useCallback(() => {
    setCurrentIndex((prev) => Math.min(prev + 1, images.length - 1));
  }, [images.length]);

  const goToPrev = useCallback(() => {
    setCurrentIndex((prev) => Math.max(prev - 1, 0));
  }, []);

  // Keyboard navigation (escape handled by useModalBehavior)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" && !isZoomed) {
        goToNext();
      } else if (e.key === "ArrowLeft" && !isZoomed) {
        goToPrev();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isZoomed, goToNext, goToPrev]);

  const getDistance = (touches: React.TouchList) => {
    if (touches.length < 2) return 0;
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      // Pinch start
      isPinching.current = true;
      initialPinchDistance.current = getDistance(e.touches);
      initialZoomScale.current = zoomScale;
      return;
    }

    if (e.touches.length === 1) {
      const touch = e.touches[0];
      touchStartRef.current = {
        x: touch.clientX,
        y: touch.clientY,
        time: Date.now(),
      };
      lastTouchRef.current = { x: touch.clientX, y: touch.clientY };
      setIsDragging(true);
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && isPinching.current) {
      // Pinch zoom
      const distance = getDistance(e.touches);
      const scale = (distance / initialPinchDistance.current) * initialZoomScale.current;
      const newScale = Math.min(Math.max(scale, 1), 4);
      setZoomScale(newScale);
      setIsZoomed(newScale > 1.1);
      return;
    }

    if (e.touches.length === 1 && isDragging) {
      const touch = e.touches[0];
      const deltaX = touch.clientX - lastTouchRef.current.x;
      const deltaY = touch.clientY - lastTouchRef.current.y;

      if (isZoomed) {
        // Pan when zoomed
        setPanOffset((prev) => ({
          x: prev.x + deltaX,
          y: prev.y + deltaY,
        }));
      } else {
        // Swipe navigation
        const totalDeltaX = touch.clientX - touchStartRef.current.x;
        setDragOffset(totalDeltaX);

        // Calculate velocity
        const timeDelta = Date.now() - touchStartRef.current.time;
        if (timeDelta > 0) {
          velocityRef.current = totalDeltaX / timeDelta;
        }
      }

      lastTouchRef.current = { x: touch.clientX, y: touch.clientY };
    }
  };

  const handleTouchEnd = () => {
    isPinching.current = false;

    if (!isDragging) return;
    setIsDragging(false);

    if (isZoomed) {
      // Reset zoom if scale is close to 1
      if (zoomScale < 1.1) {
        setIsZoomed(false);
        setZoomScale(1);
        setPanOffset({ x: 0, y: 0 });
      }
      return;
    }

    const threshold = 50;
    const velocityThreshold = 0.3;
    const swipeDistance = dragOffset;
    const velocity = velocityRef.current;

    // Determine if we should navigate
    if (swipeDistance > threshold || velocity > velocityThreshold) {
      goToPrev();
    } else if (swipeDistance < -threshold || velocity < -velocityThreshold) {
      goToNext();
    }

    // Reset drag
    setDragOffset(0);
    velocityRef.current = 0;
  };

  const handleDoubleTap = () => {
    if (isZoomed) {
      setIsZoomed(false);
      setZoomScale(1);
      setPanOffset({ x: 0, y: 0 });
    } else {
      setIsZoomed(true);
      setZoomScale(2);
    }
  };

  // Double tap detection
  const lastTapRef = useRef(0);
  const handleTap = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 300) {
      handleDoubleTap();
    }
    lastTapRef.current = now;
  };

  const handleBackdropClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  const currentImage = images[currentIndex];
  // Cached-image race shim — see hooks/useImageLoaded.ts. Without it,
  // navigating to an image the browser already has cached left the slide
  // at opacity:0 until the next swipe.
  //
  // A hook, so it stays above the `!mounted` early return.
  const [imageLoaded, setImageLoaded] = useImageLoaded(imageRef, currentImage?.url);

  const authors: PhotoAuthor[] = currentImage?.authors?.length
    ? currentImage.authors
    : currentImage?.attribution
      ? [{ name: currentImage.attribution }]
      : [];

  if (!mounted) return null;

  const carouselContent = (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label={placeName || undefined}
      tabIndex={-1}
      className={`fixed inset-0 z-[9999] flex flex-col outline-none transition-opacity duration-300 ${
        isAnimating ? "opacity-0" : "opacity-100"
      }`}
      style={{
        background: "linear-gradient(180deg, rgba(0,0,0,0.98) 0%, rgba(10,10,15,0.99) 100%)",
      }}
      onClick={handleBackdropClick}
    >
      {/* Ambient glow effect */}
      <div
        className="absolute inset-0 pointer-events-none opacity-30"
        style={{
          background: `radial-gradient(ellipse at center, rgba(255,255,255,0.05) 0%, transparent 70%)`,
        }}
      />

      {/* Header */}
      <header className="relative z-20 flex items-center justify-between px-4 py-3 sm:px-6 sm:py-4">
        {/* Close button */}
        <button
          onClick={onClose}
          className="group flex items-center gap-2 px-3 py-2 -ml-2 rounded-xl bg-white/5 hover:bg-white/10 active:bg-white/15 backdrop-blur-xl border border-white/10 transition-all duration-200"
          aria-label={t("closeGallery")}
        >
          <svg className="w-5 h-5 text-white/90" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
          <span className="hidden sm:inline text-sm font-medium text-white/80 group-hover:text-white">
            {tc("close")}
          </span>
        </button>

        {/* Title */}
        {placeName && (
          <div className="absolute left-1/2 -translate-x-1/2 text-center">
            <h2 className="text-sm sm:text-base font-medium text-white/90 truncate max-w-[200px] sm:max-w-none">
              {placeName}
            </h2>
          </div>
        )}

        {/* Counter */}
        <div className="flex items-center gap-3">
          <div className="px-3 py-1.5 rounded-full bg-white/5 backdrop-blur-xl border border-white/10">
            <span className="text-sm font-medium text-white/90">
              {currentIndex + 1}
            </span>
            <span className="text-white/55 mx-1">/</span>
            <span className="text-sm text-white/60">{images.length}</span>
          </div>
        </div>
      </header>

      {/* Main image area */}
      <div
        className="flex-1 relative overflow-hidden"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onClick={handleTap}
      >
        {/* Navigation arrows - desktop */}
        {images.length > 1 && !isZoomed && (
          <>
            <button
              onClick={(e) => {
                e.stopPropagation();
                goToPrev();
              }}
              disabled={currentIndex === 0}
              className={`hidden sm:flex absolute left-4 top-1/2 -translate-y-1/2 z-20 w-12 h-12 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-xl border border-white/10 transition-all duration-200 ${
                currentIndex === 0 ? "opacity-30 cursor-not-allowed" : "hover:scale-105"
              }`}
              aria-label={t("previousImage")}
            >
              <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                goToNext();
              }}
              disabled={currentIndex === images.length - 1}
              className={`hidden sm:flex absolute right-4 top-1/2 -translate-y-1/2 z-20 w-12 h-12 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-xl border border-white/10 transition-all duration-200 ${
                currentIndex === images.length - 1 ? "opacity-30 cursor-not-allowed" : "hover:scale-105"
              }`}
              aria-label={t("nextImage")}
            >
              <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </button>
          </>
        )}

        {/* Image container with swipe animation */}
        <div
          className="absolute inset-0 flex items-center justify-center"
          style={{
            transform: isZoomed
              ? `scale(${zoomScale}) translate(${panOffset.x / zoomScale}px, ${panOffset.y / zoomScale}px)`
              : `translateX(${dragOffset}px)`,
            transition: isDragging ? "none" : "transform 0.3s cubic-bezier(0.25, 0.46, 0.45, 0.94)",
          }}
        >
          {/* Loading skeleton */}
          {!imageLoaded && (
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="relative">
                <div className="w-16 h-16 rounded-full border-2 border-white/20 border-t-white/80 animate-spin" />
                <div className="absolute inset-0 flex items-center justify-center">
                  <svg className="w-6 h-6 text-white/55" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                </div>
              </div>
            </div>
          )}

          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            ref={imageRef}
            src={currentImage.url}
            alt={currentImage.alt || `Photo ${currentIndex + 1}`}
            className={`max-w-full max-h-full object-contain select-none transition-opacity duration-300 ${
              imageLoaded ? "opacity-100" : "opacity-0"
            }`}
            style={{
              maxWidth: "95vw",
              maxHeight: "calc(100vh - 200px)",
            }}
            onLoad={() => setImageLoaded(true)}
            draggable={false}
          />
        </div>


        {/* Zoom indicator */}
        {isZoomed && (
          <div className="absolute top-4 left-1/2 -translate-x-1/2 flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/40 backdrop-blur-sm border border-white/10">
            <svg className="w-4 h-4 text-white/70" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0zM10 7v3m0 0v3m0-3h3m-3 0H7" />
            </svg>
            <span className="text-xs text-white/70">{Math.round(zoomScale * 100)}%</span>
          </div>
        )}
      </div>

      {/* Premium Bottom Navigation */}
      <div className="relative z-20 pb-safe">
        {/* The photo's credit: its authors, Google Maps for Google's photos (in its own words, on one
            line, regular, 12 px, white), and the photo's page there. 12 px is set as such: a phone's smaller root
            size makes text-xs less than that. */}
        {(authors.length > 0 || fromGoogleMaps || currentImage.mapsUri) && (
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 pb-3 text-[12px] leading-4 text-white/80">
            {authors.length > 0 && (
              <p className="max-w-full break-words">
                {t.rich("photoBy", {
                  attribution: authors.map((author) => author.name).join(", "),
                  // The names in <author> are drawn one by one, each linked to its author's profile.
                  author: () =>
                    authors.map((author, i) => (
                      <Fragment key={i}>
                        {i > 0 && ", "}
                        {author.uri ? (
                          <a
                            href={author.uri}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="py-2 underline underline-offset-2 hover:text-white"
                          >
                            {author.name}
                          </a>
                        ) : (
                          author.name
                        )}
                      </Fragment>
                    )),
                })}
              </p>
            )}
            {fromGoogleMaps && (
              <span translate="no" className="whitespace-nowrap font-sans text-[12px] leading-4 font-normal tracking-normal text-white">
                Google Maps
              </span>
            )}
            {currentImage.mapsUri && (
              <a
                href={currentImage.mapsUri}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 whitespace-nowrap py-2 underline underline-offset-2 hover:text-white"
              >
                {t("originalPhoto")}
                <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 5h5v5m0-5L10 14M19 14v5H5V5h5" />
                </svg>
              </a>
            )}
          </div>
        )}

        {/* iOS-style progress bar - shows position in gallery */}
        {images.length > 1 && (
          <div className="flex justify-center pb-3">
            <div className="relative h-[3px] w-20 rounded-full bg-white/20 overflow-hidden">
              <div
                className="absolute inset-y-0 left-0 bg-white rounded-full transition-all duration-300 ease-out"
                style={{
                  width: `${((currentIndex + 1) / images.length) * 100}%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Premium Thumbnail Strip */}
        <div className="mx-3 sm:mx-4 mb-3 sm:mb-4 rounded-2xl bg-black/40 backdrop-blur-xl border border-white/10 overflow-hidden">
          <div
            ref={thumbnailContainerRef}
            className="flex gap-2 sm:gap-3 p-2.5 sm:p-3 overflow-x-auto scrollbar-hide"
            style={{
              scrollSnapType: "x mandatory",
              WebkitOverflowScrolling: "touch",
            }}
          >
            {images.map((image, idx) => (
              <button
                key={idx}
                onClick={() => setCurrentIndex(idx)}
                className={`group relative flex-shrink-0 transition-all duration-300 ease-out ${
                  idx === currentIndex
                    ? "scale-110 z-10"
                    : "scale-100 opacity-60 hover:opacity-90 active:scale-95"
                }`}
                style={{ scrollSnapAlign: "center" }}
                aria-label={t("viewPhoto", { index: idx + 1 })}
              >
                {/* Thumbnail container */}
                <div
                  className={`relative w-12 h-12 sm:w-14 sm:h-14 rounded-xl overflow-hidden transition-all duration-300 ${
                    idx === currentIndex
                      ? "ring-2 ring-white shadow-[0_0_20px_rgba(255,255,255,0.3)]"
                      : "ring-1 ring-white/20"
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={image.thumbnailUrl || image.url}
                    alt={t("thumbnail", { index: idx + 1 })}
                    className="absolute inset-0 w-full h-full object-cover"
                    loading="lazy"
                  />

                  {/* Gradient overlay for inactive */}
                  {idx !== currentIndex && (
                    <div className="absolute inset-0 bg-black/20 group-hover:bg-transparent transition-colors duration-200" />
                  )}

                  {/* Active glow effect */}
                  {idx === currentIndex && (
                    <div className="absolute inset-0 bg-gradient-to-t from-white/10 to-transparent" />
                  )}
                </div>

                {/* Active indicator dot */}
                {idx === currentIndex && (
                  <div className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-white shadow-[0_0_6px_rgba(255,255,255,0.8)]" />
                )}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(carouselContent, document.body);
}
