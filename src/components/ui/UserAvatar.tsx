import React, { useEffect, useState } from 'react';
import { kestrelApi } from '../../api/kestrelApi';
import { getAvatarToneClass, getUserInitials } from '../../utils/avatarHelpers';

interface UserAvatarProps {
  userId?: string | null;
  fullName?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  avatarVersion?: number;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  rounded?: 'md' | 'full';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<UserAvatarProps['size']>, string> = {
  xs: 'w-6 h-6 text-[10px]',
  sm: 'w-7 h-7 text-[11px]',
  md: 'w-9 h-9 text-xs',
  lg: 'w-14 h-14 text-base',
  xl: 'w-20 h-20 text-xl',
};

export function UserAvatar({
  userId,
  fullName,
  email,
  avatarUrl,
  avatarVersion = 0,
  size = 'sm',
  rounded = 'md',
  className = '',
}: UserAvatarProps) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    setLoadFailed(false);
    if (!userId || !avatarUrl) {
      setBlobUrl(null);
      return;
    }

    let cancelled = false;
    kestrelApi
      .fetchUserAvatarBlobUrl(userId, avatarVersion)
      .then((url) => {
        if (!cancelled) {
          setBlobUrl(url);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setBlobUrl(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [userId, avatarUrl, avatarVersion]);

  const shapeClass = rounded === 'full' ? 'rounded-full' : 'rounded-md';
  const sizeClass = SIZE_CLASSES[size];
  const initials = getUserInitials(fullName, email);
  const toneClass = getAvatarToneClass(userId || email || fullName || 'kestrel');
  const alt = fullName?.trim() || email?.trim() || 'User avatar';

  if (blobUrl && !loadFailed) {
    return (
      <img
        src={blobUrl}
        alt={alt}
        onError={() => setLoadFailed(true)}
        className={`${sizeClass} ${shapeClass} object-cover border border-[var(--border-subtle)] shrink-0 select-none ${className}`}
      />
    );
  }

  return (
    <div
      role="img"
      aria-label={alt}
      className={`${sizeClass} ${shapeClass} ${toneClass} border font-semibold flex items-center justify-center shrink-0 select-none ${className}`}
    >
      {initials}
    </div>
  );
}
