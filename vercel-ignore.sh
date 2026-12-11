#!/bin/sh

exec git diff --quiet HEAD^ HEAD -- . \
  ':(exclude,top)README.md' \
  ':(exclude,top)CONTRIBUTING.md' \
  ':(exclude,top)SECURITY.md' \
  ':(exclude,top)SUPPORT.md' \
  ':(exclude,top)CODE_OF_CONDUCT.md' \
  ':(exclude,top)AGENTS.md' \
  ':(exclude,top)CITATION.cff' \
  ':(exclude,top)LICENSE' \
  ':(exclude,top)HomebrewFormula' \
  ':(exclude,top).agents' \
  ':(exclude,glob)apps/*/README.md' \
  ':(exclude,glob)packages/*/README.md'
