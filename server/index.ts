import { app } from './app.ts'
import { host, port } from './config.ts'
import { backfillThumbnails } from './thumbnails.ts'

app.listen(port, host, () => {
  console.log('RMC Design Feedback API listening on ' + host + ':' + port)
  void backfillThumbnails().catch((error) => console.warn('Could not backfill project thumbnails:', error.message))
})
