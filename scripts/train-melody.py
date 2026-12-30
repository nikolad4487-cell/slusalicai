"""Rebuild the tiny scale-degree predictor using NumPy and synthetic examples only."""
from pathlib import Path
import numpy as np
import json

rng = np.random.default_rng(42)
n = 16000
prev, root = rng.integers(0, 10, n), rng.integers(0, 7, n)
accent, end, lift = rng.integers(0, 2, (3, n))
contour = rng.uniform(-1, 1, n)
x = np.column_stack((np.eye(10)[prev], np.eye(7)[root], accent, end, lift, contour))
# Generate training examples favoring singable leaps, chord tones and cadences.
steps = np.arange(10)[None, :]
delta = steps - prev[:, None]
degree = (steps - root[:, None]) % 7
score = -0.46 * abs(delta - contour[:,None] * 1.6) - 0.6 * (delta == 0)
score += (0.65 + 1.6*accent[:,None])*np.isin(degree, [0,2,4])
score += end[:,None]*(2.7*(degree == 0) + 1.2*(degree == 2))
score -= 0.3*abs(steps - 3 - 3*lift[:,None])
labels = np.eye(10)[np.argmax(score+rng.gumbel(size=score.shape),axis=1)]
w = rng.normal(0,.15,(21,48))
v = rng.normal(0,.15,(48,10))
for i in range(2400):
    idx = rng.integers(n,size=256)
    batch = x[idx]
    h = np.tanh(batch@w)
    prob = np.exp(h@v)
    grad = (prob/prob.sum(1,keepdims=True)-labels[idx])/len(batch)
    w -= .23 * batch.T @ ((grad @ v.T)*(1-h*h))
    v -= .23 * h.T @ grad
path=Path(__file__).resolve().parents[1]/"server"/"melody.json"
path.write_text(json.dumps([m.round(5).tolist() for m in (w,v)],separators=(',',':'))+'\n')
