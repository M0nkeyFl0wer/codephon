# fibonacci.py — clean reference implementation
# simple, iterative, no dependencies

def fibonacci(n: int) -> int:
    """Return the nth Fibonacci number. Handles n=0 and n=1 edge cases."""
    if n <= 1:
        return n
    a, b = 0, 1
    # iterate up to n, swapping in place
    for _ in range(n - 1):
        a, b = b, a + b
    return b


def fibonacci_sequence(limit: int) -> list[int]:
    """Return all Fibonacci numbers up to and including limit."""
    # yield each number as we go — lazy composition
    result = []
    a, b = 0, 1
    while a <= limit:
        result.append(a)
        a, b = b, a + b
    return result


if __name__ == "__main__":
    # print first 10 Fibonacci numbers
    for i in range(10):
        print(f"F({i}) = {fibonacci(i)}")
