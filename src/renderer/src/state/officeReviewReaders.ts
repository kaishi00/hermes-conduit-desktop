import type { OfficeReview } from './officeReviewPackage'
type Module={open:(file:Uint8Array)=>OfficeReview|Promise<OfficeReview>}
const readers=import.meta.glob<Module>('./*.office-review.ts')
export const reviewReader=(path:string) => readers['./'+(/\.(docx|pptx)$/i.exec(path)?.[1]?.toLowerCase()??'none')+'.office-review.ts']
