export function Brand({ large = false }: { large?: boolean }) {
  return <span className="brand inline-flex items-center gap-[9px] text-[15px] font-[650] tracking-[-.02em] whitespace-nowrap text-ink">
    <img className={'brand-mark block w-auto shrink-0 object-contain ' + (large ? 'h-[clamp(46px,12vw,64px)]' : 'h-[34px]')}
      src="/crm-logo.png" alt="" width={200} height={141} />
    <span>RMC <span className="brand-name font-medium">Design Feedback</span></span>
  </span>
}
