//! Run as an example in the pinned MapSynth checkout. See ../mapsynth.ko.md.
use mapsynth::{
    ab::{self, Layers, Stats},
    calib::Calib,
    field::Field,
    material::Material,
    solid::{self, At, Face, Matter},
};
use std::path::Path;

// Concrete Wall 005 spans 1.15 m. On the +Z face the local X/Y basis is GL tangent space.
fn sample(n: usize, seed: u32) -> (Material, Vec<[f32; 3]>) {
    let size_m = 1.15;
    let px = size_m / n as f32;
    let mut m = Material {
        n,
        size_m,
        albedo: Vec::with_capacity(n * n),
        height: Field::new(n, 0.0),
        rough: Field::new(n, 0.0),
    };
    let mut normals = Vec::with_capacity(n * n);
    for i in 0..n * n {
        let x = (i % n) as f32 + 0.5;
        let y = (i / n) as f32 + 0.5;
        let at = At {
            p: [x * px - size_m / 2.0, size_m / 2.0 - y * px, 0.05],
            half: [size_m / 2.0, size_m / 2.0, 0.05],
            n: [0.0, 0.0, 1.0],
            seed,
            px,
            face: Face::Finished,
            ..At::default()
        };
        let s = solid::look(Matter::Concrete, &at);
        m.albedo.push(s.albedo);
        m.height.d[i] = s.height;
        m.rough.d[i] = s.rough;
        normals.push(s.normal);
    }
    (m, normals)
}

fn record(name: &str, layers: &Layers, reference: &Stats) -> Stats {
    let s = ab::stats(layers);
    let lum = ab::band_dist(&s.lum_bands, &reference.lum_bands);
    let slope = ab::band_dist(&s.slope_bands, &reference.slope_bands);
    let rgb = (0..3)
        .map(|k| (s.mean_srgb[k] - reference.mean_srgb[k]).powi(2))
        .sum::<f32>()
        .sqrt();
    let count = layers.rough.d.len() as f64;
    let mean = layers.rough.d.iter().map(|&v| f64::from(v)).sum::<f64>() / count;
    let var = layers
        .rough
        .d
        .iter()
        .map(|&v| (f64::from(v) - mean).powi(2))
        .sum::<f64>()
        / count;
    println!(
        "{name},{lum:.4},{slope:.4},{rgb:.4},{:.4},{mean:.5},{:.5}",
        s.mean_tilt,
        var.sqrt()
    );
    s
}

fn main() {
    let args: Vec<_> = std::env::args().collect();
    let scan = Layers::load(Path::new(&args[1]), "concrete_wall_005");
    let out = Path::new(&args[2]);
    std::fs::create_dir_all(out).unwrap();
    assert_eq!(scan.n, 1024);
    let r = ab::stats(&scan);
    println!("sample,luminance_db,slope_db,mean_rgb_distance,mean_tilt_deg,rough_mean,rough_sd");
    record("reference", &scan, &r);
    let mut fit = None;
    for seed in 7..=11 {
        let (mut m, normal) = sample(scan.n, seed);
        let raw = Layers {
            n: m.n,
            albedo: m.albedo.clone(),
            rough: m.rough.clone(),
            normal,
        };
        let before = record(&format!("raw-{seed}"), &raw, &r);
        // Fit once on seed 7. Hold the curve fixed for the remaining seeds.
        fit.get_or_insert_with(|| Calib::fit(&m.albedo, &m.rough, &scan.albedo, &scan.rough))
            .apply(&mut m);
        // Preserve the solid's own normals. Material::normals would redifferentiate with wrap.
        let corrected = Layers {
            n: m.n,
            albedo: m.albedo,
            rough: m.rough,
            normal: raw.normal.clone(),
        };
        let after = record(&format!("tone-{seed}"), &corrected, &r);
        assert_eq!(before.slope_bands, after.slope_bands);
        if seed == 7 {
            ab::sheet(&scan, &raw, &out.join("raw.jpg"), "raw");
            ab::sheet(&scan, &corrected, &out.join("tone.jpg"), "tone");
        }
    }
    // A signed-axis error survives magnitude-only measurements.
    let mut flipped = scan.clone();
    for n in &mut flipped.normal {
        n[1] = -n[1];
    }
    let f = record("reference-flipped-y", &flipped, &r);
    assert_eq!(f.slope_bands, r.slope_bands);
    assert_eq!(f.mean_tilt, r.mean_tilt);
    let a = scan.lit();
    let b = flipped.lit();
    let mae = a
        .iter()
        .flatten()
        .zip(b.iter().flatten())
        .map(|(x, y)| f64::from((x - y).abs()))
        .sum::<f64>()
        / (3 * a.len()) as f64;
    assert!(mae > 0.0);
    eprintln!("flipped Y: mean absolute lit RGB error (linear, unclipped) = {mae:.6}");

    // Hold the seed and shipped tone curve constant. Width also changes the count per tile.
    let mud = Layers::load(Path::new(&args[1]), "brown_mud_leaves_01");
    let reference = ab::stats(&mud);
    let mut p = mapsynth::ground::mud_leaves(7);
    let curve = mapsynth::shipped_calib("mud_leaves").unwrap();
    assert_eq!(p.size_m, 2.0);
    for width in [2.0, 1.3] {
        p.size_m = width;
        let mut m = mapsynth::ground::grow(&p, mud.n);
        curve.apply(&mut m);
        record(
            &format!("mud-{width:.1}m"),
            &Layers::from_material(&m),
            &reference,
        );
    }
}
