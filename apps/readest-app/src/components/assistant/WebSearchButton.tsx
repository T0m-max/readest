import { Globe } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';

export function WebSearchButton({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  const _ = useTranslation();
  return (
    <button
      type='button'
      aria-pressed={active}
      aria-label={_('Search the web')}
      title={_('Search the web for this conversation')}
      className='text-base-content/65 hover:bg-base-300 aria-pressed:bg-primary/15 aria-pressed:text-primary flex size-7 shrink-0 items-center justify-center rounded-full transition-colors'
      onClick={onToggle}
    >
      <Globe className='size-4' />
    </button>
  );
}
