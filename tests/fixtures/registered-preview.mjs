import { fileURLToPath } from 'node:url'

export const previewsFixtureDirectory = fileURLToPath(new URL('./previews/', import.meta.url))
export const previewFixtureImage = fileURLToPath(new URL('./previews/fixture-page/sample.jpg', import.meta.url))
