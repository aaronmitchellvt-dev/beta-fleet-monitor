/**
 * MUI components that navigate with TanStack Router. createLink gives them the
 * router's typed `to`/`params`/`search` props and intent preloading, while keeping
 * MUI's styling props.
 */
import { Button, type ButtonProps, Link as MuiLink, type LinkProps as MuiLinkProps } from '@mui/material';
import { createLink } from '@tanstack/react-router';
import { forwardRef } from 'react';

const MuiButtonAnchor = forwardRef<HTMLAnchorElement, ButtonProps<'a'>>((props, ref) => (
  <Button component="a" ref={ref} {...props} />
));

const MuiTextAnchor = forwardRef<HTMLAnchorElement, MuiLinkProps>((props, ref) => (
  <MuiLink ref={ref} {...props} />
));

export const ButtonLink = createLink(MuiButtonAnchor);
export const TextLink = createLink(MuiTextAnchor);
