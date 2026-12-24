/** Where uploaded files are kept. In production an R2 bucket; in tests a map. */
export interface Blobs {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>
  get(key: string): Promise<Uint8Array | null>
  delete(keys: string[]): Promise<void>
}

export function r2Blobs(bucket: R2Bucket): Blobs {
  return {
    async put(key, bytes, contentType) {
      await bucket.put(key, bytes, { httpMetadata: { contentType } })
    },
    async get(key) {
      const object = await bucket.get(key)
      return object ? new Uint8Array(await object.arrayBuffer()) : null
    },
    async delete(keys) {
      // R2 deletes at most 1,000 keys a call.
      for (let start = 0; start < keys.length; start += 1000) {
        await bucket.delete(keys.slice(start, start + 1000))
      }
    }
  }
}

export function memoryBlobs(): Blobs & { keys(): string[] } {
  const files = new Map<string, Uint8Array>()
  return {
    async put(key, bytes) {
      files.set(key, bytes)
    },
    get: async (key) => files.get(key) ?? null,
    async delete(keys) {
      for (const key of keys) {
        files.delete(key)
      }
    },
    keys: () => [...files.keys()]
  }
}
