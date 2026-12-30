//! Symmetric positive definite diffusion systems in plan scan order.
//! Only the diagonal and upper band (one row of neighbours) are stored.
pub(super) struct Band {
    stride: usize,
    rows: Vec<f64>,
}

impl Band {
    pub fn new(count: usize, bandwidth: usize) -> Self {
        let stride = bandwidth + 1;
        Self {
            stride,
            rows: vec![0.0; count * stride],
        }
    }

    pub fn loss(&mut self, i: usize, watts_per_k: f64) {
        self.rows[i * self.stride] += watts_per_k;
    }

    pub fn connect(&mut self, i: usize, j: usize, watts_per_k: f64) {
        assert!(i < j && j - i < self.stride);
        self.loss(i, watts_per_k);
        self.loss(j, watts_per_k);
        self.rows[i * self.stride + j - i] -= watts_per_k;
    }

    // Cholesky, storing reciprocal diagonal for the two triangular solves.
    pub fn factor(mut self) -> Option<Factor> {
        let stride = self.stride;
        let mut rows = &mut self.rows[..];
        while !rows.is_empty() {
            let count = (rows.len() / stride).min(stride);
            let (top, below) = rows.split_at_mut(stride);
            if !(top[0] > 0.0 && top[0].is_finite()) {
                return None;
            }
            let inverse = top[0].sqrt().recip();
            top[0] = inverse;
            for x in &mut top[1..count] {
                *x *= inverse;
            }
            for (j, row) in below.chunks_exact_mut(stride).take(count - 1).enumerate() {
                let tail = &top[j + 1..count];
                for (entry, &value) in row.iter_mut().zip(tail) {
                    *entry -= tail[0] * value;
                }
            }
            rows = below;
        }
        Some(Factor(self))
    }
}

pub(super) struct Factor(Band);

impl Factor {
    pub fn solve(&self, x: &mut [f64]) {
        let rows = self.0.rows.chunks_exact(self.0.stride);
        debug_assert_eq!(rows.len(), x.len());
        for (i, row) in rows.clone().enumerate() {
            x[i] *= row[0];
            let pivot = x[i];
            for (rhs, &value) in x[i + 1..].iter_mut().zip(&row[1..]) {
                *rhs -= pivot * value;
            }
        }
        for (i, row) in rows.enumerate().rev() {
            let mut rhs = x[i];
            for (&known, &value) in x[i + 1..].iter().zip(&row[1..]) {
                rhs -= known * value;
            }
            x[i] = rhs * row[0];
        }
    }
}
