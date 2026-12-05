import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MathText } from './MathText';

describe('MathText component', () => {
  it('renders plain text, inline math, display math, and fenced code blocks', () => {
    const sample = [
      'Compute $E[X^2] - (E[X])^2$ for the matrix:',
      '$$A^T A = I$$',
      '```python\ndef fn(x):\n  return x + 1\n```',
    ].join('\n');

    const { container } = render(<MathText text={sample} />);
    expect(screen.getByText(/Compute/)).toBeInTheDocument();
    expect(container.querySelectorAll('.katex').length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector('pre code')).toHaveTextContent('def fn(x):');
  });
});
