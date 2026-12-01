import React, { useState, useEffect, useRef } from 'react';
import { useReducedMotion } from '../../hooks/useMotion';

interface ProgressiveImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src: string;
  fallbackSrc?: string;
  alt: string;
  wrapperClassName?: string;
}

/**
 * Progressive blur-up image loader with shimmer placeholder and smooth GPU transition.
 */
export const ProgressiveImage: React.FC<ProgressiveImageProps> = ({
  src,
  fallbackSrc,
  alt,
  className = '',
  wrapperClassName = '',
  onLoad,
  onError,
  ...rest
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [loaded, setLoaded] = useState(false);
  const [currentSrc, setCurrentSrc] = useState(src);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    setCurrentSrc(src);
    setLoaded(false);
  }, [src]);

  useEffect(() => {
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setLoaded(true);
    }
  }, [currentSrc]);

  return (
    <div className={`relative overflow-hidden bg-slate-100 dark:bg-[#15171C] ${wrapperClassName}`}>
      {!loaded && (
        <div
          aria-hidden="true"
          className="absolute inset-0 skeleton-shimmer bg-slate-200/70 dark:bg-[#1A1D23]"
        />
      )}
      <img
        ref={imgRef}
        src={currentSrc}
        alt={alt}
        onLoad={(e) => {
          setLoaded(true);
          onLoad?.(e);
        }}
        onError={(e) => {
          if (fallbackSrc && currentSrc !== fallbackSrc) {
            setCurrentSrc(fallbackSrc);
          } else {
            setLoaded(true);
          }
          onError?.(e);
        }}
        className={`${className} ${
          prefersReducedMotion
            ? ''
            : `transition-[opacity,filter,transform] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                loaded ? 'opacity-100 blur-0 scale-100' : 'opacity-0 blur-sm scale-[1.02]'
              }`
        }`}
        {...rest}
      />
    </div>
  );
};
