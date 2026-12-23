/** Icons of the new look: an ink shape with a turquoise plate slightly off behind it. */
const SHAPES = {
  make: "M10 3.500h4V10h6.500v4H14v6.500H10V14H3.500V10H10z",
  clips: "M8.500 2.800H20.700V16.500H18.900V5H8.500zM3 8H15.700V21.200H3zM6.200 9.300v10.600l8-5.300z",
  brand: "M12 3C6.700 3 3 6.900 3 11.800 3 17 7 21 11.600 21c2.200 0 2.700-1.700 2-3.100-.8-1.700.2-3.200 2-3.200h2.300c2 0 3.100-1.500 3.100-3.500C21 6.300 17 3 12 3zM7.300 9.700a2.200 2.200 0 1 1-.01 4.400a2.200 2.200 0 1 1 .01-4.400zM11 5.300a2.200 2.200 0 1 1-.01 4.400a2.200 2.200 0 1 1 .01-4.400zM16.400 6.800a2.200 2.200 0 1 1-.01 4.400a2.200 2.200 0 1 1 .01-4.400z",
  plug: "M7.700 2.800H8.700V8.500H15.300V2.800H16.300V8.500H19V11.500c0 3.500-2.600 5.600-5.600 6V21.200H10.600V17.500C7.600 17.100 5 15 5 11.500V8.500H7.700z",
  me: "M12 3a4.300 4.300 0 1 1-.01 8.600a4.300 4.300 0 1 1 .01-8.600zM4 21c0-4.200 3.400-6 8-6s8 1.800 8 6z",
} as const;

export function PosterIcon({ name }: { name: keyof typeof SHAPES }) {
  return (
    <svg className="pk-ic" viewBox="0 0 24 24" aria-hidden="true">
      <path className="pk-ic-plate" fillRule="evenodd" d={SHAPES[name]} />
      <path fillRule="evenodd" d={SHAPES[name]} />
    </svg>
  );
}
