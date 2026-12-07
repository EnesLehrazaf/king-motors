from __future__ import annotations

import importlib.util
from dataclasses import dataclass
from typing import Any, Callable

import numpy as np


@dataclass(frozen=True)
class BackendStatus:
    name: str
    package: str | None
    installed: bool
    enabled: bool
    reason: str


OPTIONAL_BACKENDS = {
    "catboost": "catboost",
    "lightgbm": "lightgbm",
    "xgboost": "xgboost",
}


def backend_status(*, security_review_approved: bool = False) -> dict[str, BackendStatus]:
    """Inspect optional packages without importing or installing them."""
    result = {
        "current_model": BackendStatus("current_model", "joblib/scikit-learn", True, True, "existing trusted local incumbent"),
        "statistical_median": BackendStatus("statistical_median", "numpy", True, True, "dependency already present"),
        "scikit_learn": BackendStatus("scikit_learn", "scikit-learn", True, True, "existing training dependency"),
    }
    for name, module in OPTIONAL_BACKENDS.items():
        installed = importlib.util.find_spec(module) is not None
        result[name] = BackendStatus(
            name=name,
            package=module,
            installed=installed,
            enabled=installed and security_review_approved,
            reason=("security review required before enabling" if installed and not security_review_approved
                    else "not installed; no dependency added" if not installed
                    else "enabled after explicit security review"),
        )
    return result


class MedianPriceReference:
    """A transparent training-partition median baseline, independent of vehicle features."""

    def fit(self, _features: Any, prices: Any) -> "MedianPriceReference":
        values = np.asarray(prices, dtype=float)
        if not len(values) or not np.isfinite(values).all() or (values <= 0).any():
            raise ValueError("Baseline fit requires finite positive training prices")
        self.median_ = float(np.median(values))
        return self

    def predict(self, features: Any) -> np.ndarray:
        if not hasattr(self, "median_"):
            raise RuntimeError("Baseline must be fit before predict")
        return np.full(len(features), self.median_, dtype=float)


def estimator_factories(
    *,
    current_model_factory: Callable[[], Any] | None,
    sklearn_model_factory: Callable[[], Any],
    security_review_approved: bool = False,
    optional_factories: dict[str, Callable[[], Any]] | None = None,
) -> dict[str, Callable[[], Any]]:
    """Return available estimators. Optional libraries remain disabled by default."""
    factories: dict[str, Callable[[], Any]] = {
        "statistical_median": MedianPriceReference,
        "scikit_learn": sklearn_model_factory,
    }
    if current_model_factory is not None:
        factories["current_model"] = current_model_factory
    if security_review_approved:
        for name, module in OPTIONAL_BACKENDS.items():
            if importlib.util.find_spec(module) is None:
                continue
            factory = (optional_factories or {}).get(name)
            if factory is None:
                raise RuntimeError(f"Reviewed estimator factory must be registered explicitly for {name}")
            factories[name] = factory
    return factories


def compare_estimators(
    factories: dict[str, Callable[[], Any]],
    X_train: Any,
    y_train: Any,
    X_eval: Any,
    y_eval: Any,
    metrics_fn: Callable[[Any, Any], dict[str, Any]],
) -> dict[str, dict[str, Any]]:
    """Fit isolated estimators on training rows and compare on a held-out partition."""
    output: dict[str, dict[str, Any]] = {}
    for name, factory in factories.items():
        estimator = factory()
        estimator.fit(X_train, y_train)
        prediction = np.asarray(estimator.predict(X_eval), dtype=float)
        if len(prediction) != len(y_eval):
            raise ValueError(f"Estimator {name} returned the wrong prediction count")
        output[name] = {"metrics": metrics_fn(y_eval, prediction), "predictions": prediction, "estimator": estimator}
    return output
