type Placed = { id: string; page: number; x: number; y: number; w: number; h: number };

/** A crop's pixels are decided by its page and rectangle, so these make a version that changes whenever it is re-cut. */
export const figureVersion = (f: Placed) => `${f.page}_${f.x}_${f.y}_${f.w}_${f.h}`;

/** Every component uses this URL, so the browser downloads each image once and may keep it until the crop changes. */
export const figureImageUrl = (paperId: string, f: Placed) => `/api/papers/${paperId}/figures/${f.id}/image?v=${figureVersion(f)}`;
