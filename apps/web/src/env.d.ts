/// <reference types="astro/client" />
declare namespace App {
  interface Locals {
    weavaRelease?: import('@weava/contracts').Release | null;
    weavaEntry?: import('@weava/contracts').PublishedEntry;
  }
}
