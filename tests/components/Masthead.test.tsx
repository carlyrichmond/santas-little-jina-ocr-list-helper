// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Masthead from '@/components/Masthead';

afterEach(cleanup);

describe('Masthead', () => {
  it('has a main navigation with New list and All lists, in that order', () => {
    render(<Masthead>hero</Masthead>);
    const nav = screen.getByRole('navigation', { name: 'Main' });
    const links = Array.from(nav.querySelectorAll('a'));
    expect(links.map((l) => l.textContent)).toEqual(['New list', 'All lists']);
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/', '/lists']);
  });

  it('marks no link as current when there is no current page', () => {
    render(<Masthead>hero</Masthead>);
    expect(screen.queryByRole('link', { current: 'page' })).not.toBeInTheDocument();
  });

  it('marks only New list as current on the home page', () => {
    render(<Masthead current="new">hero</Masthead>);
    expect(screen.getByRole('link', { current: 'page' })).toHaveTextContent('New list');
    expect(screen.getAllByRole('link', { current: 'page' })).toHaveLength(1);
  });

  it('marks only All lists as current on the lists pages', () => {
    render(<Masthead current="lists">hero</Masthead>);
    expect(screen.getByRole('link', { current: 'page' })).toHaveTextContent('All lists');
    expect(screen.getAllByRole('link', { current: 'page' })).toHaveLength(1);
  });

  it('has the navigation in the compact masthead too, and no tagline in either', () => {
    const { rerender } = render(<Masthead>hero</Masthead>);
    expect(screen.queryByText(/powered by/i)).not.toBeInTheDocument();
    rerender(
      <Masthead compact current="lists">
        hero
      </Masthead>,
    );
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    expect(screen.queryByText(/powered by/i)).not.toBeInTheDocument();
    expect(document.querySelector('header')).toHaveClass('compact');
  });

  it('renders the page content in the hero', () => {
    render(<Masthead>Some hero text</Masthead>);
    expect(screen.getByText('Some hero text')).toBeInTheDocument();
  });
});
