// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useTranslations } from 'next-intl';
import { Button, Col, FormGroup, Input, Label, Row } from 'design-react-kit';
import type { SiteSetting } from '@prisma/client';

import { Icon } from '@/components/ui/icon';

import type { TabProps } from './tab-props';

interface FooterLink {
  title: string;
  url: string;
  section: 'main' | 'legal';
}

export default function FooterTab({ settings, updateField }: TabProps) {
  const t = useTranslations('admin.settings.footer');

  let links: FooterLink[] = [];
  try {
    const raw =
      typeof settings.footerLinks === 'string'
        ? JSON.parse(settings.footerLinks as string)
        : settings.footerLinks;
    if (Array.isArray(raw)) links = raw;
  } catch {
    // default to empty
  }

  const updateLinks = (newLinks: FooterLink[]) => {
    // Un elenco: la colonna e' JSON, e un testo JSON tornava indietro come testo.
    updateField('footerLinks', newLinks as unknown as SiteSetting['footerLinks']);
  };

  const addLink = () => {
    updateLinks([...links, { title: '', url: '', section: 'legal' }]);
  };

  const removeLink = (index: number) => {
    updateLinks(links.filter((_, i) => i !== index));
  };

  const updateLink = (index: number, field: keyof FooterLink, value: string) => {
    const updated = links.map((l, i) => (i === index ? { ...l, [field]: value } : l));
    updateLinks(updated);
  };

  const moveLink = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= links.length) return;
    const updated = [...links];
    const temp = updated[index]!;
    updated[index] = updated[target]!;
    updated[target] = temp;
    updateLinks(updated);
  };

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h6 className="fw-semibold mb-0">{t('linksTitle')}</h6>
        <Button size="sm" color="primary" outline onClick={addLink}>
          <Icon icon="it-plus" size="xs" className="me-1" />
          {t('addLink')}
        </Button>
      </div>
      {links.length === 0 ? (
        <p className="text-muted">{t('noLinks')}</p>
      ) : (
        links.map((link, i) => (
          <div key={i} className="border rounded p-3 mb-2">
            <Row className="align-items-end">
              <Col md={4}>
                <FormGroup className="mb-0">
                  <Label htmlFor={`link-title-${i}`} className="small">
                    {t('linkTitle')}
                  </Label>
                  <Input
                    id={`link-title-${i}`}
                    value={link.title}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      updateLink(i, 'title', e.target.value)
                    }
                    bsSize="sm"
                  />
                </FormGroup>
              </Col>
              <Col md={4}>
                <FormGroup className="mb-0">
                  <Label htmlFor={`link-url-${i}`} className="small">
                    URL
                  </Label>
                  <Input
                    id={`link-url-${i}`}
                    value={link.url}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      updateLink(i, 'url', e.target.value)
                    }
                    bsSize="sm"
                  />
                </FormGroup>
              </Col>
              <Col md={2}>
                <FormGroup className="mb-0">
                  <Label htmlFor={`link-section-${i}`} className="small">
                    {t('linkSection')}
                  </Label>
                  <select
                    className="form-select form-select-sm"
                    id={`link-section-${i}`}
                    value={link.section}
                    onChange={(e) => updateLink(i, 'section', e.target.value)}
                  >
                    <option value="legal">{t('sectionLegal')}</option>
                    <option value="main">{t('sectionMain')}</option>
                  </select>
                </FormGroup>
              </Col>
              <Col md={2}>
                <div className="d-flex gap-1">
                  <Button
                    size="sm"
                    color="link"
                    className="p-1"
                    disabled={i === 0}
                    onClick={() => moveLink(i, -1)}
                    title={t('moveUp')}
                  >
                    <Icon icon="it-arrow-up" size="xs" />
                  </Button>
                  <Button
                    size="sm"
                    color="link"
                    className="p-1"
                    disabled={i === links.length - 1}
                    onClick={() => moveLink(i, 1)}
                    title={t('moveDown')}
                  >
                    <Icon icon="it-arrow-down" size="xs" />
                  </Button>
                  <Button
                    size="sm"
                    color="danger"
                    outline
                    className="p-1"
                    onClick={() => removeLink(i)}
                    title={t('removeLink')}
                  >
                    <Icon icon="it-delete" size="xs" />
                  </Button>
                </div>
              </Col>
            </Row>
          </div>
        ))
      )}
    </div>
  );
}
