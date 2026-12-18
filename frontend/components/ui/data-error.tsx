import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function DataError({ error, retry }: { error: Error | string; retry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center justify-center gap-3 px-5 py-12 text-center text-sm text-muted-foreground">
      <p>{typeof error === 'string' ? error : error.message}</p>
      <Button variant="outline" onClick={() => retry()}><RefreshCw />Try again</Button>
    </div>
  )
}
