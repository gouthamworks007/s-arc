import type { Metadata } from "next";
import PlotMyLandClient from "./PlotMyLandClient";

export const metadata: Metadata = {
  title: "Plot My Land & KMBR Setback Analyzer | S-ARC Kerala",
  description:
    "Interactive satellite GIS plot boundary mapper for Kerala lands. Measure Cents to Sq.Ft conversions, road frontage, and KMBR 2019 indicative setbacks.",
  alternates: {
    canonical: "https://southernarchitecture.in/plot-my-land",
  },
  openGraph: {
    title: "Plot My Land & KMBR Setback Analyzer | S-ARC Kerala",
    description:
      "Mark your parcel on satellite imagery, convert Cents to Sq.Ft, and check indicative KMBR 2019 setback envelopes.",
    url: "https://southernarchitecture.in/plot-my-land",
    siteName: "S-ARC — Southern Architecture",
    images: [
      {
        url: "https://southernarchitecture.in/og-image.png",
        width: 1200,
        height: 630,
        alt: "S-ARC Plot My Land Satellite Survey Tool",
      },
    ],
    locale: "en_IN",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Plot My Land & KMBR Setback Analyzer | S-ARC",
    description:
      "Mark your parcel on satellite imagery, convert Cents to Sq.Ft, and check indicative KMBR 2019 setback envelopes.",
    images: ["https://southernarchitecture.in/og-image.png"],
  },
  other: {
    "geo.region": "IN-KL",
    "geo.placename": "Kerala, South India",
    "geo.position": "9.9312;76.2673",
    "ICBM": "9.9312, 76.2673",
  },
};

const breadcrumbSchema = {
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: [
    {
      "@type": "ListItem",
      position: 1,
      name: "Home",
      item: "https://southernarchitecture.in",
    },
    {
      "@type": "ListItem",
      position: 2,
      name: "Plot My Land & KMBR Analyzer",
      item: "https://southernarchitecture.in/plot-my-land",
    },
  ],
};

export default function PlotMyLandPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbSchema) }}
      />
      <PlotMyLandClient />
    </>
  );
}
