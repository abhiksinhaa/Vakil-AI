import Link from 'next/link';
import type { Matter } from '../lib/types';

export function getMatterColor(_caseType?: string) {
  return '#1d5ed8';
}

interface MatterCardProps {
  matter: Matter;
  draftCount?: number;
}

export default function MatterCard({ matter, draftCount = 0 }: MatterCardProps) {
  const color = getMatterColor(matter.case_type);

  return (
    <Link href={`/matters/${matter.id}`} className="block group">
      <div 
        style={{
          background: '#ffffff',
          border: '1px solid #d1e0f5',
          borderRadius: '6px',
          padding: '16px'
        }}
        className="group-hover:border-gold/40 transition-colors flex items-center justify-between gap-4"
      >
        <div className="flex gap-4 items-center">
          <svg className="shrink-0" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="2" y="7" width="20" height="14" rx="2" ry="2"/>
            <path d="M16 21V5a2 2 0 00-2-2h-4a2 2 0 00-2 2v16"/>
          </svg>
          
          <div className="flex flex-col">
            <h3 className="font-semibold text-cream text-base leading-tight">{matter.title}</h3>
            <p className="text-xs text-cream/50 mt-1">{matter.case_type || 'General Matter'}</p>
            
            {matter.next_hearing_date && (
              <p className="text-xs text-gold/80 mt-1.5 font-medium flex items-center gap-1.5">
                Next Hearing: {new Date(matter.next_hearing_date).toLocaleDateString('en-IN', {
                  day: '2-digit', month: 'short', year: 'numeric'
                })}
              </p>
            )}
          </div>
        </div>
        
        <div className="flex flex-col items-end gap-1">
          {draftCount > 0 ? (
            <div className="text-xs font-medium text-cream/70 text-right">
              <span className="text-cream block mb-0.5">{draftCount}</span>
              Docs
            </div>
          ) : (
            <div className="text-xs font-medium text-cream/40 text-right">
              0 Docs
            </div>
          )}
          <span className="text-gold group-hover:translate-x-1 transition-transform mt-1">›</span>
        </div>
      </div>
    </Link>
  );
}
