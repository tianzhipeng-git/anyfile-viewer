"""Small statistics helpers used by the code sample."""

from __future__ import annotations


def mean(values: list[float]) -> float:
    if not values:
        raise ValueError("mean of empty sequence")
    return sum(values) / len(values)


def median(values: list[float]) -> float:
    ordered = sorted(values)
    middle = len(ordered) // 2
    if len(ordered) % 2:
        return ordered[middle]
    return (ordered[middle - 1] + ordered[middle]) / 2


if __name__ == "__main__":
    numbers = [3, 1, 4, 1, 5, 9, 2, 6]
    print(f"mean={mean(numbers):.3f} median={median(numbers):.1f}")
