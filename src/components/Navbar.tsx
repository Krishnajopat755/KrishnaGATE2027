import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  BookMarked,
  FileCheck2,
  History,
  Home,
  Wrench,
} from 'lucide-react';
import { isLocalEditorAvailable } from '../utils/assets';

export const Navbar: React.FC = () => {
  const showFixData = isLocalEditorAvailable();

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
      isActive
        ? 'bg-indigo-50 text-indigo-700'
        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
    }`;

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
        <NavLink to="/" className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-sm">
            <FileCheck2 className="h-5 w-5" />
          </div>
          <div>
            <div className="text-base font-bold tracking-tight text-slate-900">
              GATE Practice Portal
            </div>
            <div className="text-[11px] font-medium text-slate-500">
              Official Exam Simulator &amp; Analytics
            </div>
          </div>
        </NavLink>

        <nav className="flex flex-wrap items-center gap-1 sm:gap-2">
          <NavLink to="/" end className={linkClass}>
            <Home className="h-4 w-4" />
            <span>Papers</span>
          </NavLink>
          <NavLink to="/history" className={linkClass}>
            <History className="h-4 w-4" />
            <span>Attempts</span>
          </NavLink>
          <NavLink to="/bookmarks" className={linkClass}>
            <BookMarked className="h-4 w-4" />
            <span>Bookmarks</span>
          </NavLink>
          {showFixData && (
            <NavLink to="/fix-data" className={linkClass}>
              <Wrench className="h-4 w-4" />
              <span>Fix Data</span>
            </NavLink>
          )}
        </nav>
      </div>
    </header>
  );
};
