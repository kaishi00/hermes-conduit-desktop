export interface ImageAdmission {
  admit(details: { id: number; url: string; webContentsId?: number; resourceType: string; method: string }): boolean
  finish(details: { id: number; url: string; webContentsId?: number; resourceType: string }): void
  respond(request: Request): Promise<Response>
  revoke(): void
}
export function createImageAdmission(boardJson: string, ownerId: number, current: () => boolean): ImageAdmission
