// Colour shared by the strip (film.js) and the enlarger (grade.js), so a frame looks the same in both.
// Everything is mixed on sRGB values, the scale the film LUTs and the slider are read on.

export const COLOR = /* glsl */`
vec3 encodeSRGB(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
vec3 decodeSRGB(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }

// the undeveloped picture: a panchromatic negative's idea of it, on a slightly warm silver paper
vec3 silver(vec3 srgb) {
  float y = dot(decodeSRGB(srgb), vec3(0.27, 0.62, 0.11));
  float v = encodeSRGB(vec3(y)).r;
  v = mix(v, v * v * (3.0 - 2.0 * v), 0.3);
  return clamp(vec3(v) + v * (1.0 - v) * vec3(0.022, 0.004, -0.026), 0.0, 1.0);
}

// k 0..1 takes the silver picture to the film's colour the way dyes couple: the yellow layer first, then
// magenta, then cyan, and in each the shadows ahead of the highlights
vec3 develop(vec3 mono, vec3 film, float k) {
  vec3 at = vec3(0.17, 0.09, 0.0) + mono.g * 0.2;
  return mix(mono, film, smoothstep(at, at + 0.63, vec3(k)));
}
`;
