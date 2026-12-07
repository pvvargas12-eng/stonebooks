// Monument shape line art for the Permit Builder's "Add shape" picker.
// The pictures are static files under public/permit-shapes/, drawn from true
// 3D solids by scripts/permit-shapes/ (shapes.js builds the stones, make-png.js
// renders them). To change a shape, edit the solid there and re-render.

const TOPS = [['serp', 'Serp top'], ['flat', 'Flat top'], ['oval', 'Oval top']]
const FAMILIES = [
  ['single-upright', 'Single upright'],
  ['double-upright', 'Double upright'],
  ['single-slant', 'Single slant'],
  ['double-slant', 'Double slant'],
]
const src = (id) => `/permit-shapes/${id}.png`

export const PERMIT_SHAPE_GROUPS = [
  ...FAMILIES.map(([key, label]) => ({
    label,
    shapes: TOPS.map(([top, topLabel]) => ({ id: `${key}-${top}`, label: topLabel, src: src(`${key}-${top}`) })),
  })),
  {
    label: 'Markers',
    shapes: [
      { id: 'hickey', label: 'Hickey', src: src('hickey') },
      { id: 'flat-marker', label: 'Flat marker', src: src('flat-marker') },
    ],
  },
]
