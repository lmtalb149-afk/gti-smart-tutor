import React from 'react';

interface GtiLogoProps {
  variant?: 'light' | 'dark';
  size?: 'sm' | 'md' | 'lg';
}

export const GtiLogo: React.FC<GtiLogoProps> = ({ variant = 'dark', size = 'md' }) => {
  const dimensions = size === 'lg' ? 'w-14 h-14' : size === 'sm' ? 'w-8 h-8' : 'w-10 h-10';
  const bgClass = variant === 'light' ? 'bg-white text-[#0A1F3D]' : 'bg-[#0A1F3D] text-white';

  return (
    <div
      className={`${dimensions} ${bgClass} rounded-xl flex items-center justify-center shrink-0 shadow-sm border border-blue-900/15`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-3/4 h-3/4"
      >
        <path
          d="M20 4L34 11.5V28.5L20 36L6 28.5V11.5L20 4Z"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path
          d="M14.5 16.5H25.5M20 16.5V27"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <circle cx="20" cy="11.5" r="2" fill="currentColor" />
      </svg>
    </div>
  );
};
