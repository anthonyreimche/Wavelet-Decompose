/* Reference vectors for the CPU model in src/model.ts, from the upstream code.
 *
 * wav_get_mean_pixel_1D, and the row and column loops around it, are GEGL's
 * operations/common/wavelet-blur-1d.c (GPL-3.0-or-later) as upstream has them,
 * with GeglBuffer reads replaced by an edge-clamped read (GEGL_ABYSS_CLAMP).
 * main() follows GIMP's plug-ins/common/wavelet-decompose.c (GPL-3.0-or-later)
 * for a float image: each scale is the previous level minus its wavelet blur
 * at radius 2^id, grain-extracted (in - blur + 0.5); the last blur is the
 * residual.
 *
 * Build and run (writes gegl-reference.json beside this file):
 *   gcc -O2 -o gegl_ref gegl_ref.c -lm && ./gegl_ref > gegl-reference.json
 */

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define W 29
#define H 19
#define SCALES 6

typedef float gfloat;
typedef double gdouble;
typedef int gint;

static inline void
wav_get_mean_pixel_1D (gfloat  *src,
                       gfloat  *dst,
                       gint     radius)
{
  gint     i, offset;
  gdouble  weights[3] = {0.25, 0.5, 0.25};
  gdouble  acc[3]     = {0.0, };

  for (i = 0; i < 3; i++)
    {
      offset  = i * radius * 3;
      acc[0] += src[offset]     * weights[i];
      acc[1] += src[offset + 1] * weights[i];
      acc[2] += src[offset + 2] * weights[i];
    }

  dst[0] = acc[0];
  dst[1] = acc[1];
  dst[2] = acc[2];
}

static int clampi (int v, int lo, int hi) { return v < lo ? lo : v > hi ? hi : v; }

/* gegl_buffer_get over a row with GEGL_ABYSS_CLAMP. */
static void
get_row (const gfloat *img, int y, int x0, int width, gfloat *out)
{
  for (int i = 0; i < width; i++)
    memcpy (out + 3 * i, img + 3 * (y * W + clampi (x0 + i, 0, W - 1)), 3 * sizeof (gfloat));
}

static void
get_col (const gfloat *img, int x, int y0, int height, gfloat *out)
{
  for (int i = 0; i < height; i++)
    memcpy (out + 3 * i, img + 3 * (clampi (y0 + i, 0, H - 1) * W + x), 3 * sizeof (gfloat));
}

static void
wav_hor_blur (const gfloat *src, gfloat *dst, gint radius)
{
  gfloat *src_buf = malloc ((W + 2 * radius) * sizeof (gfloat) * 3);
  for (int y = 0; y < H; y++)
    {
      gint offset = 0;
      get_row (src, y, -radius, W + 2 * radius, src_buf);
      for (int x = 0; x < W; x++)
        {
          wav_get_mean_pixel_1D (src_buf + offset, dst + 3 * (y * W + x), radius);
          offset += 3;
        }
    }
  free (src_buf);
}

static void
wav_ver_blur (const gfloat *src, gfloat *dst, gint radius)
{
  gfloat *src_buf = malloc ((H + 2 * radius) * sizeof (gfloat) * 3);
  gfloat *dst_buf = malloc (H * sizeof (gfloat) * 3);
  for (int x = 0; x < W; x++)
    {
      gint offset = 0;
      get_col (src, x, -radius, H + 2 * radius, src_buf);
      for (int y = 0; y < H; y++)
        {
          wav_get_mean_pixel_1D (src_buf + offset, dst_buf + offset, radius);
          offset += 3;
        }
      for (int y = 0; y < H; y++)
        memcpy (dst + 3 * (y * W + x), dst_buf + 3 * y, 3 * sizeof (gfloat));
    }
  free (src_buf);
  free (dst_buf);
}

/* gegl:wavelet-blur: horizontal, then vertical, at ceil (radius). */
static void
wavelet_blur (gfloat *img, gdouble radius)
{
  gint    r   = (gint) ceil (radius);
  gfloat *tmp = malloc (W * H * 3 * sizeof (gfloat));
  if (r == 0) { free (tmp); return; }
  wav_hor_blur (img, tmp, r);
  wav_ver_blur (tmp, img, r);
  free (tmp);
}

static double hash (int x, int y, int c)
{
  double s = sin (x * 127.1 + y * 311.7 + c * 74.7) * 43758.5453;
  return s - floor (s);
}

static void print_array (const char *name, const gfloat *a, int n, int last)
{
  printf ("  \"%s\": [", name);
  for (int i = 0; i < n; i++) printf ("%s%.9g", i ? "," : "", a[i]);
  printf ("]%s\n", last ? "" : ",");
}

int
main (void)
{
  static gfloat image[W * H * 3], level[W * H * 3], blur[W * H * 3], scales[SCALES][W * H * 3];

  /* A ramp with a hard edge, a fine checker and noise. */
  for (int y = 0; y < H; y++)
    for (int x = 0; x < W; x++)
      for (int c = 0; c < 3; c++)
        {
          double v = 0.1 + 0.6 * x / (W - 1) + (x > 17 ? 0.15 : 0.0) + 0.05 * (((x + y) & 1) ? 1 : -1) +
                     0.1 * (hash (x, y, c) - 0.5);
          image[3 * (y * W + x) + c] = (gfloat) v;
        }

  memcpy (level, image, sizeof image);
  for (int id = 0; id < SCALES; id++)
    {
      memcpy (blur, level, sizeof level);
      wavelet_blur (blur, pow (2.0, id));
      for (int i = 0; i < W * H * 3; i++) scales[id][i] = level[i] - blur[i] + 0.5f;
      memcpy (level, blur, sizeof blur);
    }

  printf ("{\n  \"width\": %d,\n  \"height\": %d,\n  \"scales\": %d,\n", W, H, SCALES);
  print_array ("image", image, W * H * 3, 0);
  printf ("  \"layers\": [\n");
  for (int id = 0; id < SCALES; id++)
    {
      printf ("    [");
      for (int i = 0; i < W * H * 3; i++) printf ("%s%.9g", i ? "," : "", scales[id][i]);
      printf ("]%s\n", id + 1 < SCALES ? "," : "");
    }
  printf ("  ],\n");
  print_array ("residual", level, W * H * 3, 1);
  printf ("}\n");
  return 0;
}
