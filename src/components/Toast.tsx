import { set, useStore } from "@/store"

export function Toast() {
  const toast = useStore((s) => s.toast)
  if (!toast) return null
  return (
    <div
      key={toast.id}
      className="fixed bottom-10 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-lg border bg-background px-3.5 py-2 text-sm shadow-xl"
    >
      <span>{toast.message}</span>
      {toast.action && (
        <button
          onClick={() => {
            toast.action!.run()
            set({ toast: null })
          }}
          className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          {toast.action.label}
        </button>
      )}
    </div>
  )
}
