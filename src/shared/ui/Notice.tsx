export function Notice({ message }: { message: string }) {
  return <p className="notice rounded-control border border-[#fecaca] bg-danger-soft px-3 py-2.5 text-[13px] wrap-anywhere text-danger" role="alert">{message}</p>
}
